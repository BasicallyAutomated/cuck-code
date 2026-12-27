/**
 * A chat's turn on OpenCode (./runtime.ts): one run of `opencode serve` (../../engines/run.ts `startEngineRun`, engine
 * `opencode`) as the turn's account, in the session's folder (its own lane's worktree, the project's folder, or a
 * projectless chat's private one), streamed into the reply as a Claude Code turn is (../../sessions/relayed-turn.ts):
 * its words, reasoning and tool calls, each permission prompt the same card, its reported cost on the ledger.
 *
 *  - It resumes its own OpenCode session (`engine_harness_sessions`, per account), kept in the account's own OpenCode
 *    folder (`stateDir`), so the next turn continues it; another account starts afresh.
 *  - What it is told first (../../sessions/claude-turn.ts): the notes recalled for the message and, on a fresh OpenCode
 *    session, the project documents, plus what the chat did that OpenCode has not seen (the handoff, "Carry the
 *    conversation", its own seen mark `opencode`), then the attached files' paths.
 *  - This app's own tools reach it as an MCP server (../../engines/tools-bridge.ts), as they reach Codex: the `/mcp`
 *    catalogue's and the session's own agent tools (`report_issue` among them: no card, in every mode), each through
 *    the session's gate; the run is told when to call `report_issue` (the same sentence every model gets).
 *  - Its model: the chat's catalogue model, named to OpenCode by ./models.ts; with none picked, the first model the
 *    account serves.
 *  - It ends as any turn ends: the turn saved, OpenCode marked as having seen it, the learner and the handoff.
 */
import { randomUUID } from 'node:crypto';
import { engineEffort } from '@cuckcode/agent-runtime';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import type { Turn } from '@cuckcode/agent-runtime';
import type { PermissionRequestPart } from '../../../../src/api/contract/index.ts';
import type { Principal } from '../../../core/auth/principal.ts';
import { withTenant } from '../../../core/db/tenancy.ts';
import { HttpError } from '../../../core/errors.ts';
import type { AppServices } from '../../../core/module.ts';
import { modulesRun } from '../../../core/running-modules.ts';
import { sessionTreeDir } from '../../acceptance/host.ts';
import { actorOf, sealingKey } from '../../accounts/context.ts';
import type { AccountsEnv } from '../../accounts/service.ts';
import { usableAccounts } from '../../accounts/service.ts';
import { openForCode } from '../../code/workspace.ts';
import { enginesRoot } from '../../engines/accounts.ts';
import { actionOf, type RelaySummary } from '../../engines/relay.ts';
import { DEFAULT_BINARIES, startEngineRun } from '../../engines/run.ts';
import { accountFolders, EngineRefused, type EngineKeyVendor } from '../../engines/sign-in.ts';
import { ToolsBridge } from '../../engines/tools-bridge.ts';
import { mergeBackOf } from '../../lanes/merge-back.ts';
import { queueSessionLearning } from '../../memory/learning/queue.ts';
import { autoReviewedDecide } from '../../sessions/claude-auto-review.ts';
import { memoryToolsForRun, type RunApprover } from '../../sessions/claude-tools.ts';
import { claudeHandoffFor, markSeenThrough } from '../../sessions/claude-handoff.ts';
import { prepareEngineFiles, turnContextOf, turnMessage } from '../../sessions/claude-turn.ts';
import { chatFolderOf } from '../../sessions/engine-files.ts';
import type { EngineRunTools } from '../../sessions/engine-run-tools.ts';
import { hostingOf } from '../../sessions/hosting.ts';
import { liveTurnsOf } from '../../sessions/live.ts';
import { runAsker } from '../../sessions/on-claude-code.ts';
import { waitForPerson } from '../../sessions/person-answer.ts';
import { isChatsContainer } from '../../sessions/projectless-runtime.ts';
import { safeCosts, transcriptOf } from '../../sessions/relayed-turn.ts';
import { harnessResumeIdOf, saveHarnessResumeId } from '../../sessions/harness-sessions.ts';
import { pgSessionStore, type SessionOwner } from '../../sessions/store.ts';
import type { HarnessTurnRequest } from '../registry.ts';
import { accountServing, catalogueModels } from './runtime.ts';
import { openCodeModelPlan, type OpenCodeModelPlan } from './models.ts';
import { personTimeZone } from '../../settings/module.ts';

/** The handoff's seen mark for this harness (../../sessions/claude-handoff.ts). */
export const OPENCODE_SEEN = 'opencode';

const accountsEnv = (services: AppServices): AccountsEnv => ({
  db: services.db,
  key: sealingKey(services),
  now: services.now,
});

/** What OpenCode is said to have done when it failed, plainly, and that nothing ran in its place. */
export function openCodeError(label: string, said: string | null): string {
  const raw = (said ?? '').trim();
  const quoted = raw === '' ? '' : ` (OpenCode said: ${raw.slice(0, 300)})`;
  if (/invalid api key|unauthori[sz]ed|\b401\b|authenticat/i.test(raw))
    return `${label} was refused by its provider: check its key in Settings › My AI accounts. Nothing ran in its place.${quoted}`;
  if (/rate.?limit|quota|too many requests|\b429\b/i.test(raw))
    return `${label} is at its provider's limit: try again later or pick another model. Nothing ran in its place.${quoted}`;
  return `OpenCode, on ${label}, stopped with an error${quoted === '' ? '.' : `:${quoted.slice(1)}`}`;
}

const refusalText = (label: string, refused: EngineRefused): string => {
  switch (refused.reason) {
    case 'not-installed':
      return 'OpenCode isn’t installed on this machine, so this chat cannot run on it here. Install it, or convert the chat to another harness.';
    case 'not-signed-in':
      return `${label} has no key saved: add it in Settings › My AI accounts, then send this again.`;
    case 'wrong-kind':
      return `${label} cannot run OpenCode: OpenCode runs on API-key or local-model accounts only, never a subscription.`;
    case 'no-account':
      return `${label} is no longer one of your accounts here: pick another model for this chat.`;
  }
};

/** The model and provider settings a turn runs with: the chat's model, else the account's first. */
async function planFor(
  services: AppServices,
  principal: Principal,
  accountId: string,
  modelId: string | undefined,
): Promise<{ readonly plan: OpenCodeModelPlan; readonly modelId: string } | null> {
  const env = accountsEnv(services);
  const rows = await usableAccounts(env, actorOf(principal));
  const row = rows.find((entry) => entry.id === accountId);
  if (row === undefined) return null;
  const now = env.now();
  const models = catalogueModels();
  const wanted =
    modelId === undefined
      ? models.find((model) => accountServing([row], model.id, now) !== null)
      : models.find((model) => model.id === modelId);
  if (wanted === undefined) return null;
  const plan = openCodeModelPlan(row.vendor as EngineKeyVendor, row.base_url, wanted, row.label);
  return plan === null ? null : { plan, modelId: wanted.id };
}

/** Starts the reply's turn on OpenCode. Returns once it is registered; a turn that cannot start is saved failed. */
// eslint-disable-next-line @typescript-eslint/require-await -- async so a refusal reaches the caller as a rejection
export async function startOnOpenCode(request: HarnessTurnRequest): Promise<void> {
  const { services, principal, session, runKey, content, choice, account, extras } = request;
  const owner: SessionOwner = { userId: principal.userId, orgId: principal.org?.id ?? null };
  const live = liveTurnsOf(services);
  const controller = live.open(runKey, session.id, owner);
  const store = pgSessionStore({ services, owner, newId: randomUUID });
  const turnId = randomUUID();
  const base: Turn = {
    id: turnId,
    sessionId: session.id,
    status: 'running',
    input: content,
    steps: [],
    startedAt: services.now().getTime(),
    endedAt: null,
    error: null,
  };
  live.emit(runKey, { type: 'turn.started', turnId, sessionId: session.id });
  const { sink, finalSteps } = transcriptOf(services, runKey, turnId);
  const reply = { spoke: false };
  const filing = { principal, session: { id: session.id, title: session.title } };
  const failed = (error: string): RelaySummary => ({
    engineSessionId: null,
    state: 'failed',
    error,
    reportedCostUsd: null,
    cards: 0,
  });
  const work = (async (): Promise<Turn> => {
    await store.saveTurn(base);
    await store.updateSession(session.id, { status: 'running' });
    let summary: RelaySummary;
    let bridge: ToolsBridge | null = null;
    let native: EngineRunTools | null = null;
    try {
      const projectless = await isChatsContainer(services, session.projectId);
      const project = projectless
        ? { dir: chatFolderOf(services, session.id) }
        : await withTenant(services.db, owner, (db) => openForCode(db, services, principal, session.projectId, 'work'));
      await mkdir(project.dir, { recursive: true, ...(projectless ? { mode: 0o700 } : {}) });
      const root = 'id' in project ? await sessionTreeDir(services, project, session.id) : project.dir;
      const planned = await planFor(services, principal, account.accountId, choice.modelId);
      if (planned === null)
        throw new HttpError(
          'validation',
          `${account.label} serves no model OpenCode can run here: pick a model this account serves.`,
        );
      // Its own OpenCode folder for this account: the sessions it keeps there are what the next turn resumes.
      const stateDir =
        owner.orgId === null
          ? undefined
          : path.join(
              path.dirname(accountFolders(enginesRoot(services), owner.orgId, account.accountId).config),
              'opencode',
            );
      if (stateDir !== undefined) await mkdir(stateDir, { recursive: true, mode: 0o700 });
      const resumeId =
        stateDir === undefined
          ? null
          : await harnessResumeIdOf(services, owner, session.id, 'opencode', account.accountId);
      const fresh = resumeId === null;
      const files = await prepareEngineFiles(services, session.id, turnId, extras.files ?? []);
      // This app's own tools: the `/mcp` catalogue's and the session's agent tools, each through the session's gate.
      const ask = runAsker(services, runKey, session.id, filing, sink);
      // A write `/mcp` asks the person about (`wipe_worktree`) is one more card in this session, whatever its mode.
      const approve: RunApprover = async ({ tool, title }) => {
        const card: PermissionRequestPart = {
          type: 'permission_request',
          id: randomUUID(),
          action: actionOf(tool),
          tool: `mcp.${tool}`,
          target: title,
          cwd: null,
          sessionRule: `mcp.${tool}`,
          options: ['allow_once', 'deny'],
          status: 'pending',
          decision: null,
        };
        const decision = await waitForPerson(services, runKey, session.id, card, filing, controller.signal);
        sink.card({ ...card, status: decision === 'deny' ? 'denied' : 'allowed', decision });
        return decision !== 'deny';
      };
      const mcp = projectless
        ? []
        : memoryToolsForRun(services, principal, { sessionId: session.id, projectId: session.projectId }, approve);
      native = await request.runTools({
        session,
        root: session,
        runKey,
        task: content,
        parentModel: () => null,
        emit: (event) => {
          live.emit(runKey, event);
        },
        ask,
        reply: true,
        taken: new Set(mcp.map((tool) => tool.name)),
        engineJudges: session.mode === 'auto',
      });
      const tools = [...mcp, ...native.tools];
      const planOnly = session.mode === 'plan';
      bridge = tools.length === 0 ? null : await ToolsBridge.open(tools, () => planOnly);
      const context = await turnContextOf(services, principal, session, content, {
        fresh,
        documents: !projectless,
        toolNames: tools.map((tool) => tool.name),
        extras,
        signal: controller.signal,
      });
      const handoff = await claudeHandoffFor(services, principal, session, {
        fresh,
        signal: controller.signal,
        engine: OPENCODE_SEEN,
      });
      const message = turnMessage(
        content,
        { ...context, sections: [...(handoff === null ? [] : [handoff]), ...context.sections] },
        files.lines,
      );
      const modeNow = async () => (await store.getSession(session.id))?.mode ?? 'plan';
      const run = await startEngineRun(
        {
          env: accountsEnv(services),
          actor: actorOf(principal),
          accountsRoot: enginesRoot(services),
          binaries: { ...DEFAULT_BINARIES, opencode: services.config.OPENCODE_BINARY },
          costs: (recorded) => safeCosts(services, recorded, session.id),
          ...(bridge === null ? {} : { toolServer: bridge }),
          ...(native.prompt === null ? {} : { systemPrompt: native.prompt }),
        },
        {
          engine: 'opencode',
          timeZone: await personTimeZone(services.db, principal.userId),
          projectId: session.projectId,
          sessionId: session.id,
          root,
          mode: session.mode,
          modelId: planned.plan.engineModel,
          ...(choice.effort === undefined ? {} : { effort: engineEffort(choice.effort) }),
          account: { accountId: account.accountId, billed: account.billed },
          resumeId,
          context: session.ledger,
          message,
          ...(stateDir === undefined ? {} : { stateDir }),
          ...(planned.plan.providerConfig === undefined ? {} : { providerConfig: planned.plan.providerConfig }),
        },
        {
          sink: {
            ...sink,
            text: (delta) => {
              if (delta.trim() !== '') reply.spoke = true;
              sink.text(delta);
            },
            started: (engineSessionId) => {
              void saveHarnessResumeId(
                services,
                owner,
                session.id,
                'opencode',
                account.accountId,
                engineSessionId,
                planned.modelId,
              ).catch((error: unknown) => {
                services.log.warn({ err: error, sessionId: session.id }, 'sessions: the OpenCode id was not kept');
              });
            },
          },
          decide: autoReviewedDecide({
            mode: modeNow,
            reviewer: null,
            clock: {
              now: () => services.now().getTime(),
              sleep: (ms, signal) =>
                new Promise<void>((resolve, reject) => {
                  const timer = setTimeout(resolve, ms);
                  signal.addEventListener(
                    'abort',
                    () => {
                      clearTimeout(timer);
                      reject(new Error('aborted'));
                    },
                    { once: true },
                  );
                }),
            },
            session,
            root,
            task: content,
            recent: () => [],
            askPerson: (card) => waitForPerson(services, runKey, session.id, card, filing, controller.signal),
          }),
        },
        controller.signal,
      );
      summary = await run.done;
      if (summary.state === 'failed') summary = { ...summary, error: openCodeError(account.label, summary.error) };
      if (summary.engineSessionId !== null)
        await saveHarnessResumeId(
          services,
          owner,
          session.id,
          'opencode',
          account.accountId,
          summary.engineSessionId,
          planned.modelId,
        );
    } catch (error) {
      summary = failed(
        error instanceof EngineRefused
          ? refusalText(account.label, error)
          : error instanceof HttpError
            ? error.message
            : openCodeError(account.label, error instanceof Error ? error.message : null),
      );
    } finally {
      await bridge?.close().catch(() => undefined);
      await native?.close().catch(() => undefined);
    }
    if (summary.state === 'failed' && summary.error !== null)
      sink.text(reply.spoke ? `\n\n${summary.error}` : summary.error);
    const turn: Turn = {
      ...base,
      status: summary.state,
      steps: finalSteps(null),
      endedAt: services.now().getTime(),
      error: summary.state === 'failed' ? (summary.error ?? 'the turn failed') : null,
    };
    await store.saveTurn(turn);
    if (summary.state !== 'failed')
      await markSeenThrough(services, owner, session.id, turnId, OPENCODE_SEEN).catch((error: unknown) => {
        services.log.warn({ err: error, sessionId: session.id }, 'sessions: the OpenCode handoff mark was not kept');
      });
    await store.updateSession(session.id, { status: 'idle' });
    const ends = (await isChatsContainer(services, session.projectId)) ? undefined : hostingOf(services).turnEnded;
    if (ends === undefined || !modulesRun(services, ['memory', 'memory-documents']))
      queueSessionLearning(services, principal, session, turn);
    await Promise.resolve(ends?.(principal, session, turn)).catch((error: unknown) => {
      services.log.warn({ err: error, sessionId: session.id }, 'sessions: the turn end could not be recorded');
    });
    return turn;
  })();
  void work
    .then((turn) => {
      live.emit(runKey, { type: 'turn.ended', turn });
    })
    .catch((error: unknown) => {
      services.log.warn({ err: error, sessionId: session.id }, 'sessions: a turn on OpenCode failed to run');
      live.emit(runKey, {
        type: 'turn.ended',
        turn: { ...base, status: 'failed', endedAt: services.now().getTime(), error: 'the turn failed to run' },
      });
    })
    .finally(() => {
      live.release(runKey, session.id);
      if (modulesRun(services, ['lanes'])) mergeBackOf(services).turnEnded(session.projectId, session.id);
    });
}
