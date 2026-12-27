/**
 * A Claude Code session opened in Claude Code's own terminal (terminal mode, ./service.ts): the REAL interactive
 * `claude` (`CLAUDE_CODE_BINARY`), resumed on the session's own Claude Code session as its current Claude account,
 * exactly where its engine runs resume it (../on-claude-code.ts):
 *
 *   claude --resume <engine session> | --session-id <new uuid>
 *          --permission-mode <the session's mode> [--model <id>] [--effort <level>] [--settings {"ultracode":true}]
 *          --mcp-config <this terminal's file> [--allowedTools <the reads>] [--append-system-prompt <memory>]
 *
 * under the account's own config folder and home (`engineEnv`: the engines' allowlist plus the account, nothing of the
 * host's credentials), with `DISABLE_AUTOUPDATER=1` and the engine-run marker (a project's own hooks stay silent), in
 * the folder the session's Claude Code session ran in (`claude --resume` finds a session by its working folder): the
 * project's folder, or a folder of it a terminal run started in. A session that has no Claude Code session yet starts
 * one under a new id, recorded at once, so its file is read from its first line. The run gets this app's `/mcp` tools
 * for the session over a loopback server of its own (../../engines/tools-bridge.ts), the memory block and the handoff
 * of what this app's agent did that Claude Code has not seen, as engine runs do.
 */
import { randomUUID } from 'node:crypto';
import { chmod, mkdtemp, realpath, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { AgentSession } from '@cuckcode/agent-runtime';
import type { Principal } from '../../../core/auth/principal.ts';
import { withTenant } from '../../../core/db/tenancy.ts';
import { HttpError } from '../../../core/errors.ts';
import type { AppServices } from '../../../core/module.ts';
import { actorOf, sealingKey } from '../../accounts/context.ts';
import { openForCode } from '../../code/workspace.ts';
import { sessionTreeDir } from '../../acceptance/host.ts';
import { enginesRoot, accountSignIns } from '../../engines/accounts.ts';
import { claudeCodeInstall } from '../../engines/claude-install.ts';
import { ENGINE_RUN_MARKER, MCP_TOOL_TIMEOUT_MS, MODE_FLAG } from '../../engines/claude-code.ts';
import { keepClaudeTranscripts } from '../../engines/claude-retention.ts';
import { accountFolders, EngineRefused, engineEnv } from '../../engines/sign-in.ts';
import { ToolsBridge } from '../../engines/tools-bridge.ts';
import { claudeCodeGate } from '../../governance/gates.ts';
import { resumePlan } from '../claude-account-carry.ts';
import { conversationLeftBehind } from '../claude-conversation-copies.ts';
import { claudeContextFor } from '../claude-context.ts';
import { claudeHandoffFor, ultracodeOf } from '../claude-handoff.ts';
import { memoryToolsForRun } from '../claude-tools.ts';
import { adoptFromStart, holdTranscriptPlace, transcriptFileOf } from '../claude-transcripts.ts';
import { sessionChoiceOf } from '../choice.ts';
import { sessionFocusOf } from '../focus.ts';
import {
  claudeCodeModelOf,
  plainEngineError,
  resumeRowsOf,
  saveResumeId,
  type ClaudeSessionEngine,
} from '../on-claude-code.ts';
import type { SessionOwner } from '../store.ts';
import type { TerminalLaunch } from './launch.ts';

/** Where this terminal's run ran: what the transcript reader needs once it ends. */
export interface ClaudeTerminalRun {
  readonly accountId: string;
  readonly engineSessionId: string;
}

const refusal = (label: string, refused: EngineRefused): HttpError => {
  switch (refused.reason) {
    case 'not-signed-in':
      return new HttpError('unavailable', plainEngineError(label, 'not logged in'));
    case 'not-installed':
      return new HttpError('unavailable', 'Claude Code isn’t installed on this machine.');
    case 'wrong-kind':
    case 'no-account':
      return new HttpError(
        'conflict',
        `${label} cannot run Claude Code in this project now: pick its Claude account again in Settings › Claude Code accounts.`,
      );
  }
};

/** Whether `dir` is a folder inside `root` (both as real paths). */
async function folderInside(dir: string, root: string): Promise<boolean> {
  const info = await stat(dir).catch(() => null);
  if (info?.isDirectory() !== true) return false;
  const [real, base] = await Promise.all([realpath(dir), realpath(root)]);
  return real === base || real.startsWith(`${base}${path.sep}`);
}

/**
 * The session's Claude Code session to resume: the one it ran last, its own or carried from the account it ran as
 * then (../claude-account-carry.ts); null: a fresh one.
 */
async function resumeOf(
  services: AppServices,
  owner: SessionOwner & { readonly orgId: string },
  sessionId: string,
  accountId: string,
): Promise<string | null> {
  const rows = await resumeRowsOf(services, owner, sessionId);
  const leftBehind = await conversationLeftBehind(services, owner, sessionId);
  const plan = await resumePlan(leftBehind === null ? rows : [leftBehind, ...rows], accountId, {
    configOf: (other) => accountFolders(enginesRoot(services), owner.orgId, other).config,
    save: (id) => saveResumeId(services, owner, sessionId, accountId, id),
  });
  return plan.kind === 'own' || plan.kind === 'carried' ? plan.resumeId : null;
}

/** How Claude Code starts for `session` in its terminal (or why it cannot), and what to undo when it ends. */
export async function claudeTerminalLaunch(
  services: AppServices,
  principal: Principal,
  session: AgentSession,
  engine: Extract<ClaudeSessionEngine, { kind: 'claude-code' }>,
): Promise<TerminalLaunch & { readonly run: ClaudeTerminalRun }> {
  const orgId = principal.org?.id;
  if (orgId === undefined) throw new HttpError('conflict', 'Claude Code runs only inside an organisation.');
  const owner = { userId: principal.userId, orgId };
  const install = await claudeCodeInstall(services);
  if (!install.installed) throw new HttpError('unavailable', 'Claude Code isn’t installed on this machine.');
  const { project, focus, choice } = await withTenant(services.db, owner, async (db) => ({
    project: await openForCode(db, services, principal, session.projectId, 'work'),
    focus: await sessionFocusOf(db, session.id),
    choice: await sessionChoiceOf(db, session.id),
  }));
  const modelId = claudeCodeModelOf(choice.modelId ?? undefined);
  // A4b.4: a project (or org) that blocks the Claude Code bridge never starts it; the trail records the run.
  const governed = await claudeCodeGate(
    services.db,
    { orgId, userId: principal.userId },
    { projectId: session.projectId, sessionId: session.id, modelId },
    services.now,
  );
  const signIns = accountSignIns(
    { db: services.db, key: sealingKey(services), now: services.now },
    actorOf(principal),
    enginesRoot(services),
  );
  const signIn = await signIns.signIn(engine.accountId, 'claude-code').catch((error: unknown) => {
    throw error instanceof EngineRefused ? refusal(engine.label, error) : error;
  });
  // On a key, Claude Code still runs in the account's own folder: without one it would read the host's sign-in.
  if (
    signIn.kind === 'codex-home' ||
    (signIn.kind === 'api-key' && (signIn.vendor !== 'anthropic' || signIn.claudeFolders === undefined))
  )
    throw refusal(engine.label, new EngineRefused('wrong-kind'));
  const configDir = signIn.kind === 'claude-config' ? signIn.configDir : (signIn.claudeFolders?.config ?? '');

  // The Claude Code session: the one the session has (its file known from where it ends now), else a new one.
  let engineSessionId = await resumeOf(services, owner, session.id, engine.accountId);
  const file = engineSessionId === null ? null : await transcriptFileOf(configDir, engineSessionId);
  // The folder the session works in: its own lane's worktree when it has one (../own-lane.ts), else the project's.
  const tree = await sessionTreeDir(services, project, session.id);
  let cwd = tree;
  if (engineSessionId !== null && file !== null) {
    await holdTranscriptPlace(services, owner, { accountId: engine.accountId, ...file }, engineSessionId, session.id);
    if (file.cwd !== null && (await folderInside(file.cwd, tree))) cwd = file.cwd;
  }
  const fresh = engineSessionId === null || file === null;
  if (fresh) {
    engineSessionId = randomUUID();
    await saveResumeId(services, owner, session.id, engine.accountId, engineSessionId);
    adoptFromStart(services, engineSessionId);
  }
  const resumeId = engineSessionId ?? randomUUID();

  // What engine runs start with: the memory block, and what this app's agent did that Claude Code has not seen.
  const memory = await claudeContextFor(services, principal, session.projectId, {
    engine: true,
    focusPath: focus.focusPath,
  });
  const handoff = await claudeHandoffFor(services, principal, session, {
    fresh,
    signal: AbortSignal.timeout(30_000),
  });
  const systemPrompt = [memory, handoff === null ? null : `## ${handoff.label}\n${handoff.text}`]
    .filter((text): text is string => text !== null && text.trim() !== '')
    .join('\n\n');

  // This app's `/mcp` tools for this session, over a loopback server of this terminal's own (its token in a 0600 file).
  const bridge = await ToolsBridge.open(
    memoryToolsForRun(services, principal, { sessionId: session.id, projectId: session.projectId }),
    () => false,
  );
  const runDir = await mkdtemp(path.join(tmpdir(), 'session-terminal-'));
  const cleanup = async (): Promise<void> => {
    await bridge.close();
    await rm(runDir, { recursive: true, force: true });
  };
  try {
    await chmod(runDir, 0o700);
    const mcpFile = path.join(runDir, 'mcp.json');
    await writeFile(
      mcpFile,
      JSON.stringify({
        mcpServers: {
          [bridge.name]: {
            type: 'http',
            url: bridge.url,
            headers: { Authorization: `Bearer ${bridge.token}` },
            timeout: MCP_TOOL_TIMEOUT_MS,
          },
        },
      }),
      { mode: 0o600 },
    );
    const args = [
      ...(fresh ? ['--session-id', resumeId] : ['--resume', resumeId]),
      '--permission-mode',
      MODE_FLAG[session.mode],
      ...(modelId === null ? [] : ['--model', modelId]),
      ...(choice.effort === null ? [] : ['--effort', choice.effort]),
      ...((await ultracodeOf(services, owner, session.id)) ? ['--settings', JSON.stringify({ ultracode: true })] : []),
      '--mcp-config',
      mcpFile,
      ...(bridge.readOnlyNames.length === 0 ? [] : ['--allowedTools', bridge.readOnlyNames.join(',')]),
      ...(systemPrompt === '' ? [] : ['--append-system-prompt', systemPrompt]),
    ];
    const env = engineEnv(process.env, signIn, {
      TERM: 'xterm-256color',
      // The pinned binary stays the one that runs: Claude Code's own updater never replaces it from the account's home.
      DISABLE_AUTOUPDATER: '1',
      [ENGINE_RUN_MARKER]: '1',
      MCP_TOOL_TIMEOUT: String(MCP_TOOL_TIMEOUT_MS),
      CLAUDE_CODE_MCP_TOOL_IDLE_TIMEOUT: String(MCP_TOOL_TIMEOUT_MS),
    });
    // Claude Code deletes conversations it thinks are old when it starts: the account folder keeps them first.
    const configDir = env['CLAUDE_CONFIG_DIR'];
    if (configDir !== undefined) await keepClaudeTranscripts(configDir);
    await governed.done();
    return {
      name: 'claude',
      binary: services.config.CLAUDE_CODE_BINARY,
      args,
      cwd,
      env,
      runDir,
      cleanup,
      run: { accountId: engine.accountId, engineSessionId: resumeId },
    };
  } catch (error) {
    await cleanup();
    throw error;
  }
}
