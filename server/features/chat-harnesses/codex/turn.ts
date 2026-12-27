/**
 * A chat's turn on Codex (the Codex harness's `startTurn`): one run of `codex app-server` (../../engines/run.ts
 * `startEngineRun`, engine `codex`) as the turn's account, in the session's folder (its own lane's worktree, the
 * project's folder, or a projectless chat's private one), streamed into the reply as a Claude Code turn is
 * (../../sessions/relayed-turn.ts): its words, reasoning and tool calls, each approval the same card, its tokens on
 * the ledger as reported.
 *
 *  - It resumes its own Codex thread per account (`store`), which Codex keeps in that account's own CODEX_HOME, so the
 *    next turn continues it; another account starts a thread of its own.
 *  - What it is told first (../../sessions/claude-turn.ts): the notes recalled for the message and, on a fresh thread,
 *    the project documents, plus what the chat did that Codex has not seen (`handoff`), then the attached files.
 *  - This app's own tools reach it as an MCP server (../../engines/tools-bridge.ts): the `/mcp` catalogue's and the
 *    session's own agent tools, each through the session's gate, as a Claude Code run gets them.
 *  - A message sent while it works is steered into the turn (Codex's `turn/steer`): the returned `steer`.
 *  - Out of usage: the turn fails saying so and when the account comes back (../../engines/run.ts marks it out).
 *
 * `store` and `handoff` are the shared harness ones at registration (../../sessions/harness-sessions.ts and
 * ../../sessions/claude-handoff.ts with the seen mark `codex`, on the shared-harness lane); this file takes them as
 * arguments so it stands on its own.
 */
import { randomUUID } from 'node:crypto';
import { engineEffort } from '@cuckcode/agent-runtime';
import { mkdir } from 'node:fs/promises';
import type { AgentSession, ContextSection, Turn } from '@cuckcode/agent-runtime';
import type { PermissionRequestPart } from '../../../../src/api/contract/index.ts';
import type { Principal } from '../../../core/auth/principal.ts';
import { withTenant } from '../../../core/db/tenancy.ts';
import { HttpError } from '../../../core/errors.ts';
import type { AppServices } from '../../../core/module.ts';
import { modulesRun } from '../../../core/running-modules.ts';
import { sessionTreeDir } from '../../acceptance/host.ts';
import { actorOf, sealingKey } from '../../accounts/context.ts';
import type { AccountsEnv } from '../../accounts/service.ts';
import { openForCode } from '../../code/workspace.ts';
import { enginesRoot } from '../../engines/accounts.ts';
import { actionOf, type RelaySummary } from '../../engines/relay.ts';
import { DEFAULT_BINARIES, startEngineRun } from '../../engines/run.ts';
import { EngineRefused } from '../../engines/sign-in.ts';
import { ToolsBridge } from '../../engines/tools-bridge.ts';
import { mergeBackOf } from '../../lanes/merge-back.ts';
import { queueSessionLearning } from '../../memory/learning/queue.ts';
import { autoReviewedDecide } from '../../sessions/claude-auto-review.ts';
import { memoryToolsForRun, type RunApprover } from '../../sessions/claude-tools.ts';
import { prepareEngineFiles, turnContextOf, turnMessage } from '../../sessions/claude-turn.ts';
import { chatFolderOf } from '../../sessions/engine-files.ts';
import type { EngineRunTools } from '../../sessions/engine-run-tools.ts';
import { hostingOf } from '../../sessions/hosting.ts';
import { liveTurnsOf } from '../../sessions/live.ts';
import { runAsker } from '../../sessions/on-claude-code.ts';
import { waitForPerson } from '../../sessions/person-answer.ts';
import { isChatsContainer } from '../../sessions/projectless-runtime.ts';
import { safeCosts, transcriptOf } from '../../sessions/relayed-turn.ts';
import { pgSessionStore, type SessionOwner } from '../../sessions/store.ts';
import { CODEX_MODELS } from './runtime.ts';
import type { HarnessTurnRequest, HarnessTurnStarted } from '../registry.ts';
import { landedSteersOf, steersOf } from '../../sessions/steers.ts';
import { personTimeZone } from '../../settings/module.ts';

/** The handoff's seen mark for this harness (../../sessions/claude-handoff.ts `markSeenThrough`'s `engine`). */
export const CODEX_SEEN = 'codex';
/** The harness id its threads are kept under (`engine_harness_sessions.harness`). */
export const CODEX_HARNESS = 'codex';

/** Where a session's Codex thread is kept per account (the shared `engine_harness_sessions`, at registration). */
export interface CodexThreadStore {
  resumeIdOf(services: AppServices, owner: SessionOwner, sessionId: string, accountId: string): Promise<string | null>;
  saveResumeId(
    services: AppServices,
    owner: SessionOwner,
    sessionId: string,
    accountId: string,
    threadId: string,
    modelId: string | null,
  ): Promise<void>;
}

/** What the chat did that Codex has not seen, and the mark that it has now (the shared handoff, seen mark `codex`). */
export interface CodexHandoff {
  sectionFor(
    services: AppServices,
    principal: Principal,
    session: AgentSession,
    options: { readonly fresh: boolean; readonly signal: AbortSignal },
  ): Promise<ContextSection | null>;
  markSeen(services: AppServices, owner: SessionOwner, sessionId: string, turnId: string): Promise<void>;
}

const accountsEnv = (services: AppServices): AccountsEnv => ({
  db: services.db,
  key: sealingKey(services),
  now: services.now,
});

/** The model a message names, as Codex takes it: one Codex lists; anything else (another harness's) its own default. */
export const codexModelOf = (modelId: string | undefined): string | null =>
  modelId !== undefined && CODEX_MODELS.some((model) => model.id === modelId) ? modelId : null;

/** What Codex is said to have done when it failed, plainly, and that nothing ran in its place. */
export function codexError(label: string, summary: Pick<RelaySummary, 'error' | 'limit'>): string {
  const raw = (summary.error ?? '').trim();
  const quoted = raw === '' ? '' : ` (Codex said: ${raw.slice(0, 300)})`;
  if (summary.limit !== undefined)
    return `${label} is out of Codex usage${summary.limit.resetsAt === null ? '' : ` until ${summary.limit.resetsAt}`}. Nothing ran in its place.${quoted}`;
  if (/not signed in|unauthori[sz]ed|\b401\b|codex login/i.test(raw))
    return `${label} is not signed in to Codex here: sign it in in Settings › Harnesses. Nothing ran in its place.${quoted}`;
  return `Codex, on ${label}, stopped with an error${quoted === '' ? '.' : `:${quoted.slice(1)}`}`;
}

const refusalText = (label: string, refused: EngineRefused): string => {
  switch (refused.reason) {
    case 'not-installed':
      return 'Codex isn’t installed on this machine, so this chat cannot run on it here. Install it, or convert the chat to another harness.';
    case 'not-signed-in':
      return `${label} has no key saved: add it in Settings › My AI accounts, then send this again.`;
    case 'wrong-kind':
      return `${label} cannot run Codex: Codex runs on a ChatGPT plan or an OpenAI key.`;
    case 'no-account':
      return `${label} is no longer one of your accounts here: pick another account for this chat.`;
  }
};

/**
 * Starts the reply's turn on Codex. Resolves once it is registered, with a `steer` for a message sent while it works
 * (../../sessions/steers.ts attaches it): a message sent before Codex has started waits for it, one sent once the turn
 * is over is not taken (false: it is carried to the next turn). A turn that cannot start is saved failed.
 */
// eslint-disable-next-line @typescript-eslint/require-await -- async so a refusal reaches the caller as a rejection
export async function startOnCodex(
  request: HarnessTurnRequest,
  deps: { readonly store: CodexThreadStore; readonly handoff: CodexHandoff },
): Promise<HarnessTurnStarted> {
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
  const { sink, finalSteps, mark } = transcriptOf(services, runKey, turnId);
  // The person's messages that land in it, kept in the turn's record as each lands (../../sessions/steers.ts).
  const landedSteers = landedSteersOf(
    base,
    (turn) => store.saveTurn(turn),
    (error: unknown) => {
      services.log.warn({ err: error, sessionId: session.id }, 'codex: a landed message was not kept in the turn');
    },
  );
  const reply = { spoke: false };
  const filing = { principal, session: { id: session.id, title: session.title } };
  // The run's own steer, once Codex has started (null: the turn ended, or it never started).
  let steerReady: (steer: ((text: string) => Promise<boolean>) | null) => void = () => undefined;
  const steering = new Promise<((text: string) => Promise<boolean>) | null>((resolve) => {
    steerReady = resolve;
  });
  const failed = (error: string): RelaySummary => ({
    engineSessionId: null,
    state: 'failed',
    error,
    reportedCostUsd: null,
    cards: 0,
  });
  const modelId = codexModelOf(choice.modelId);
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
      const resumeId = await deps.store.resumeIdOf(services, owner, session.id, account.accountId);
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
      const handoff = await deps.handoff.sectionFor(services, principal, session, { fresh, signal: controller.signal });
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
          binaries: { ...DEFAULT_BINARIES, codex: services.config.CODEX_BINARY },
          costs: (recorded) => safeCosts(services, recorded, session.id),
          ...(bridge === null ? {} : { toolServer: bridge }),
          ...(native.prompt === null ? {} : { systemPrompt: native.prompt }),
        },
        {
          engine: 'codex',
          timeZone: await personTimeZone(services.db, principal.userId),
          projectId: session.projectId,
          sessionId: session.id,
          root,
          mode: session.mode,
          modelId,
          ...(choice.effort === undefined ? {} : { effort: engineEffort(choice.effort) }),
          account: { accountId: account.accountId, billed: account.billed },
          resumeId,
          context: session.ledger,
          message,
          images: files.images,
        },
        {
          sink: {
            ...sink,
            text: (delta) => {
              if (delta.trim() !== '') reply.spoke = true;
              sink.text(delta);
            },
            // A message the person sent mid-turn landed (Codex echoed it): it shows there in the reply.
            landed: () => {
              landedSteers.land(steersOf(services).landed(runKey, session.id, mark()));
            },
            started: (threadId) => {
              void deps.store
                .saveResumeId(services, owner, session.id, account.accountId, threadId, modelId)
                .catch((error: unknown) => {
                  services.log.warn({ err: error, sessionId: session.id }, 'sessions: the Codex thread was not kept');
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
          ...(extras.onPlanApproved === undefined ? {} : { onPlanApproved: extras.onPlanApproved }),
        },
        controller.signal,
      );
      steerReady(run.steer ?? null);
      summary = await run.done;
      if (summary.state === 'failed') summary = { ...summary, error: codexError(account.label, summary) };
      if (summary.engineSessionId !== null)
        await deps.store.saveResumeId(services, owner, session.id, account.accountId, summary.engineSessionId, modelId);
    } catch (error) {
      summary = failed(
        error instanceof EngineRefused
          ? refusalText(account.label, error)
          : error instanceof HttpError
            ? error.message
            : codexError(account.label, { error: error instanceof Error ? error.message : null }),
      );
    } finally {
      steerReady(null);
      await bridge?.close().catch(() => undefined);
      // The lent tools' own end: the host's answer uninstalled, the crew let go, the tests and the tool host closed.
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
      ...(await landedSteers.close()),
    };
    await store.saveTurn(turn);
    if (summary.state !== 'failed')
      await deps.handoff.markSeen(services, owner, session.id, turnId).catch((error: unknown) => {
        services.log.warn({ err: error, sessionId: session.id }, 'sessions: the Codex handoff mark was not kept');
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
      services.log.warn({ err: error, sessionId: session.id }, 'sessions: a turn on Codex failed to run');
      live.emit(runKey, {
        type: 'turn.ended',
        turn: { ...base, status: 'failed', endedAt: services.now().getTime(), error: 'the turn failed to run' },
      });
    })
    .finally(() => {
      live.release(runKey, session.id);
      if (modulesRun(services, ['lanes'])) mergeBackOf(services).turnEnded(session.projectId, session.id);
    });
  return { steer: async (text) => ((await steering) ?? (() => Promise.resolve(false)))(text) };
}
