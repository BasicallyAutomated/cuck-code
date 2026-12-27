/**
 * A session's crew on Claude Code (2026-11-20).
 *
 * WHICH subagents (2026-11-28): on this app's agent, only one its parent started with
 * `claudeCode` (`start_subagent`; its model and effort are the parent's pick), never every subagent because the
 * person has a Claude account (that sent a local model's crew to the subscription unasked, its card still naming the
 * ladder's model). In a Claude Code session's own crew (`byDefault`), every subagent the parent did not name another
 * model for, with Claude Code's default model unless it chose one. A subagent its parent started with `harness:
 * 'cuck-code'` (2026-11-29) never does, in either crew: this app's agent runs it (its named model, the project's
 * default worker model, or the ladder's pick; @cuckcode/agent-runtime/subagents › harness.ts).
 *
 * WHICH ACCOUNT: until 2026-12-07 each ran on the project's Claude account and never another (the strict resolver: its
 * own assignment, else the person's app default; or the account the root chat picked, ../accounts/claude-chat.ts). The
 * owner relaxed that on 2026-12-07 (in chat): its parent may name, in `claudeCode.account`, one of the Claude accounts
 * the person ALREADY linked and may use in this project (by name or id, any case; the same accounts a chat may pick),
 * and that subagent alone runs as it (../accounts/claude-named.ts). An unknown, unlinked or not-usable account is
 * refused at the start with the list of the person's linked Claude accounts, never a silent fall back to the project's;
 * one that can no longer run is refused at its turn. Named none: the project's account (or the root chat's pick),
 * exactly as before.
 *
 * Each subagent turn is one `claude` run in the project's folder, as that account, in the subagent's mode,
 * with the memory block and this app's tools (./claude-context.ts, ./claude-tools.ts, and this app's agent tools as a
 * crew member of the agent has them: ./engine-run-tools.ts, its actions asked as the session's cards labelled with who
 * asked). Its words and tool calls are the
 * subagent's steps (its crew card shows them), its permission prompts are the session's cards (labelled with who
 * asked), its final words are its result back to the orchestrator, and its reported cost is on the ledger under the
 * subagent's own context, Billed to the account. Its Claude Code session is kept per subagent, so a rerun (the ladder's
 * climb) resumes it.
 *
 * When the account runs out (Claude Code's own signal, ../engines/claude-stream.ts), the project's setting decides:
 * `stop` fails the subagent saying so; `extra-usage` keeps running the binary (the account's own extra usage) and says
 * so if that did not cover it; `api` runs the same task on this app's agent at once (the project's model chain) and
 * says so in the session, and so does every later subagent until
 * the account resets. Never a move to another Claude account on its own (only the one its parent named, above).
 */
import { randomUUID } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import type { AgentRuntime, AgentSession, Turn } from '@cuckcode/agent-runtime';
import { agentPickOf, claudeCodeOf, parentDecides, type ClaudeSubagents } from '@cuckcode/agent-runtime/subagents';
import type { ClaudeCodeChoice } from '@cuckcode/agent-runtime';
import { isServerAdmin, type Principal } from '../../core/auth/principal.ts';
import { withTenant } from '../../core/db/tenancy.ts';
import type { AppServices } from '../../core/module.ts';
import { modulesRun } from '../../core/running-modules.ts';
import { ClaudeAccountRefused, claudeAssignmentFor } from '../accounts/claude.ts';
import { chatEngineFor } from '../accounts/claude-chat.ts';
import { claudeAccountNamed, namableClaudeAccounts, namedEngineFor } from '../accounts/claude-named.ts';
import { sessionChoiceOf } from './choice.ts';
import { actorOf, sealingKey } from '../accounts/context.ts';
import { openForCode } from '../code/workspace.ts';
import { enginesRoot } from '../engines/accounts.ts';
import type { RelaySummary } from '../engines/relay.ts';
import { DEFAULT_BINARIES, startEngineRun } from '../engines/run.ts';
import { EngineRefused } from '../engines/sign-in.ts';
import { TOOLS_SERVER, ToolsBridge } from '../engines/tools-bridge.ts';
import { claudeContextFor, withRunPrompt } from './claude-context.ts';
import { sessionFocusOf } from './focus.ts';
import { memoryToolsForRun } from './claude-tools.ts';
import type { EngineRunTools, EngineRunToolsFor } from './engine-run-tools.ts';
import { crewsOf } from './crew.ts';
import { liveTurnsOf } from './live.ts';
import {
  afterRanOut,
  claudeCodeModelOf,
  claudeWaterfallOf,
  limitOf,
  runAsker,
  plainEngineError,
  resumeIdOf,
  saveResumeId,
  waterfallNotice,
} from './on-claude-code.ts';
import { waitForPerson } from './person-answer.ts';
import { safeCosts, transcriptInto } from './relayed-turn.ts';
import { asOwner, pgSessionStore, type SessionOwner } from './store.ts';
import { personTimeZone } from '../settings/module.ts';

/** Who the crew's subagents run as: the project's Claude account, or this app's agent (no account), or a refusal. */
export type CrewEngine =
  | { readonly kind: 'agent' }
  | { readonly kind: 'claude-code'; readonly accountId: string; readonly label: string; readonly billed: boolean }
  | { readonly kind: 'refused'; readonly message: string };

/**
 * The crew's engine in `projectId` for this person: Claude Code as the ONE account the strict resolver names (the
 * sessions switch decides the session's own turns, not its subagents'), or the account the root chat picked for
 * itself (`rootSessionId`, ../accounts/claude-chat.ts: its crew runs as it does); this app's agent when there is none.
 * `named`: the linked account a subagent's parent named for it (`claudeCode.account`, 2026-12-07; see the
 * header), which runs it instead while the person may use it here. A revoked account, or a pick or a named account
 * that may no longer run, is a refusal said as such, never a move to the API or to another account.
 */
export async function crewEngineOf(
  services: AppServices,
  owner: SessionOwner,
  projectId: string,
  rootSessionId: string | null = null,
  named: string | null = null,
): Promise<CrewEngine> {
  if (owner.orgId === null || !modulesRun(services, ['accounts', 'engines'])) return { kind: 'agent' };
  const env = { db: services.db, key: sealingKey(services), now: services.now };
  const actor = { userId: owner.userId, orgId: owner.orgId, manager: false, roleId: 'member' };
  if (named !== null) return namedEngineFor(env, actor, projectId, named);
  const picked =
    rootSessionId === null
      ? null
      : (await asOwner(services, owner, (db) => sessionChoiceOf(db, rootSessionId))).claudeAccountId;
  if (picked !== null) return chatEngineFor(env, actor, projectId, picked);
  try {
    const assignment = await claudeAssignmentFor(env, actor, projectId);
    return {
      kind: 'claude-code',
      accountId: assignment.accountId,
      label: assignment.label,
      billed: assignment.kind === 'api-key',
    };
  } catch (error) {
    if (!(error instanceof ClaudeAccountRefused)) throw error;
    return error.reason === 'unassigned' ? { kind: 'agent' } : { kind: 'refused', message: error.message };
  }
}

export interface CrewOnClaudeSeams {
  /** Test seam (a verifier swaps it to prove its check fails): never set by the app. */
  readonly engineOf?: typeof crewEngineOf;
  /**
   * This app's agent tools for each member's run (./service.ts › `engineRunToolsFor`; the app always passes it).
   * Absent: the members are lent the `/mcp` tools only.
   */
  readonly runTools?: EngineRunToolsFor;
  /**
   * A Claude Code session's own crew: a subagent its parent did not name another model for runs on Claude Code too.
   * Absent: only a subagent started with `claudeCode` does (this app's agent's crew).
   */
  readonly byDefault?: boolean;
}

/**
 * What `start_subagent` offers for Claude Code subagents in `projectId`: its Claude account, or null when it has none.
 * `byDefault`: the crew's members run as Claude Code unless their parent names a model (a Claude Code session's own
 * crew, `CrewOnClaudeSeams.byDefault`), which its `harness` description says. `named` and `accounts`: the other
 * linked Claude accounts its parent may name for one subagent (`claudeCode.account`, 2026-12-07; see the header).
 */
export async function claudeSubagentsFor(
  services: AppServices,
  owner: SessionOwner,
  projectId: string,
  byDefault = false,
  rootSessionId: string | null = null,
): Promise<ClaudeSubagents | null> {
  const engine = await crewEngineOf(services, owner, projectId, rootSessionId);
  if (engine.kind !== 'claude-code' || owner.orgId === null) return null;
  const env = { db: services.db, key: sealingKey(services), now: services.now };
  const actor = { userId: owner.userId, orgId: owner.orgId, manager: false, roleId: 'member' };
  return {
    account: engine.label,
    model: (asked) => claudeCodeModelOf(asked.trim().toLowerCase()),
    billing: engine.billed ? 'api' : 'subscription',
    ...(byDefault ? { byDefault: true } : {}),
    named: (asked) => claudeAccountNamed(env, actor, projectId, asked),
    accounts: (await namableClaudeAccounts(env, actor, projectId)).map((row) => row.label),
  };
}

/**
 * `inner` (the crew's runtime) with each SUBAGENT turn run on Claude Code when the project has a Claude account (see
 * the header). The root session's own turns, and every turn when there is no account, go to `inner` unchanged.
 */
export function crewOnClaudeCode(
  services: AppServices,
  principal: Principal,
  root: AgentSession,
  runKey: string,
  inner: AgentRuntime,
  seams: CrewOnClaudeSeams = {},
): AgentRuntime {
  // Claude Code runs unconfined on this machine: a crew of someone who is not an admin stays on this app's own agent,
  // in the sandbox (accounts phase 5, ./outside-engines.ts).
  if (!isServerAdmin(principal)) return inner;
  const owner: SessionOwner = { userId: principal.userId, orgId: principal.org?.id ?? null };
  const store = pgSessionStore({ services, owner, newId: randomUUID });
  const live = liveTurnsOf(services);
  // The reply its words and cards go to: the one that started the crew while it runs, else the session's running
  // reply (a worker goes on after the reply that started it ended, ./crew.ts).
  const replyKey = (): string => live.running(root.id) ?? runKey;
  const say = (text: string): void => {
    const key = replyKey();
    live.emit(key, { type: 'text.delta', turnId: key, text: `\n\n${text}\n\n` });
  };
  return {
    ...inner,
    async runTurn(sessionId, input, io, signal) {
      const subagent = await store.getSession(sessionId);
      if (subagent?.parentId === null || subagent === null) return inner.runTurn(sessionId, input, io, signal);
      const choice = claudeCodeOf(subagent.subagent);
      // Parent by request: a worker whose model the parent named (or escalated to) runs on this app's agent with that
      // model, governed and billed like any call; the project's Claude account never takes it. Neither does any
      // subagent of this app's agent that its parent did not start with `claudeCode`, nor one it asked to run on this
      // app's own agent (`harness: 'cuck-code'`), nor one it named a ladder entry for (`entry`: the ladder runs that
      // entry's model here; before, a Claude Code session's crew ran it as Claude Code's default, the entry dropped).
      const entryNamed = subagent.subagent !== null && agentPickOf(subagent.subagent) !== null;
      if (
        subagent.subagent?.harness === 'cuck-code' ||
        (choice === null && (parentDecides(subagent.subagent) || entryNamed || seams.byDefault !== true))
      )
        return inner.runTurn(sessionId, input, io, signal);
      // The linked account its parent named for it (`claudeCode.account`), else the crew's own, as before.
      const engine = await (seams.engineOf ?? crewEngineOf)(
        services,
        owner,
        root.projectId,
        root.id,
        choice?.accountId ?? null,
      );
      if (engine.kind === 'agent')
        return choice === null
          ? inner.runTurn(sessionId, input, io, signal)
          : failed(store, subagent, input, services.now(), NO_CLAUDE_ACCOUNT);
      if (engine.kind === 'refused') return failed(store, subagent, input, services.now(), engine.message);
      // Out, and the project continues on the API: the agent takes it, and the session is told.
      const waterfall = await claudeWaterfallOf(services, owner, root.projectId, engine);
      if (waterfall !== null) {
        say(waterfallNotice(waterfall.label, waterfall.until));
        return inner.runTurn(sessionId, input, io, signal);
      }
      const { turn, limit } = await onClaudeCode(
        services,
        principal,
        subagent,
        input,
        io,
        signal,
        engine,
        replyKey(),
        root,
        seams.runTools,
        choice,
      );
      if (limit === null) return turn;
      const out = await afterRanOut(services, owner, root.projectId, engine, limit.resetsAt);
      if (out.whenOut !== 'api') {
        const ended: Turn = { ...turn, status: 'failed', error: out.text };
        await store.saveTurn(ended);
        return ended;
      }
      say(out.text);
      return inner.runTurn(sessionId, input, io, signal);
    },
  };
}

const NO_CLAUDE_ACCOUNT =
  'this project has no Claude account now, so the Claude Code subagent its parent chose could not start; start it ' +
  'without claudeCode, or with harness cuck-code';

async function failed(
  store: ReturnType<typeof pgSessionStore>,
  session: AgentSession,
  input: string,
  now: Date,
  error: string,
): Promise<Turn> {
  const turn: Turn = {
    id: randomUUID(),
    sessionId: session.id,
    status: 'failed',
    input,
    steps: [],
    startedAt: now.getTime(),
    endedAt: now.getTime(),
    error,
  };
  await store.saveTurn(turn);
  return turn;
}

/** One subagent turn as one Claude Code run (see the header). Its turn, and whether the account ran out. */
async function onClaudeCode(
  services: AppServices,
  principal: Principal,
  subagent: AgentSession,
  input: string,
  io: Parameters<AgentRuntime['runTurn']>[2],
  signal: AbortSignal,
  engine: Extract<CrewEngine, { kind: 'claude-code' }>,
  runKey: string,
  root: AgentSession,
  runTools: EngineRunToolsFor | undefined,
  choice: ClaudeCodeChoice | null,
): Promise<{ readonly turn: Turn; readonly limit: { readonly resetsAt: string | null } | null }> {
  const owner: SessionOwner = { userId: principal.userId, orgId: principal.org?.id ?? null };
  const store = pgSessionStore({ services, owner, newId: randomUUID });
  const turnId = randomUUID();
  const startedAt = services.now().getTime();
  io.emit({ type: 'turn.started', turnId, sessionId: subagent.id });
  // Recorded as running from its start, as this app's agent records its turns (./crew-records.ts reads it back; a
  // restart meanwhile leaves it for the sweep to end as interrupted, ./sweep.ts), not only once it ended.
  await store.saveTurn({
    id: turnId,
    sessionId: subagent.id,
    status: 'running',
    input,
    steps: [],
    startedAt,
    endedAt: null,
    error: null,
  });
  const { sink, finalSteps } = transcriptInto(
    (event) => {
      io.emit(event);
    },
    runKey,
    turnId,
  );
  const filing = { principal, session: { id: root.id, title: root.title } };
  let summary: RelaySummary;
  let bridge: ToolsBridge | null = null;
  let native: EngineRunTools | null = null;
  let limit: { readonly resetsAt: string | null } | null = null;
  let detachSteer: (() => void) | null = null;
  try {
    const { project, focus } = await withTenant(services.db, owner, async (db) => ({
      project: await openForCode(db, services, principal, root.projectId, 'work'),
      focus: await sessionFocusOf(db, root.id),
    }));
    await mkdir(project.dir, { recursive: true });
    const run = { sessionId: subagent.id, projectId: root.projectId };
    const mcp = memoryToolsForRun(services, principal, run);
    // As a crew member of this app's agent: no lanes or crew of its own; an action is a card labelled with who asked.
    native =
      runTools === undefined
        ? null
        : await runTools({
            session: subagent,
            root,
            runKey,
            task: input,
            emit: (event) => {
              io.emit(event);
            },
            ask: runAsker(services, runKey, root.id, filing, sink, `asked by ${subagent.title}`),
            reply: false,
            taken: new Set(mcp.map((tool) => tool.name)),
            // Its prompt names the lent tools as Claude Code shows them (`mcp__app__report_issue`).
            toolPrefix: `mcp__${TOOLS_SERVER}__`,
            // Started in Auto: Claude Code's classifier judges each action (../engines/claude-code.ts).
            engineJudges: subagent.mode === 'auto',
          });
    const tools = [...mcp, ...(native?.tools ?? [])];
    bridge = tools.length === 0 ? null : await ToolsBridge.open(tools, () => subagent.mode === 'plan');
    // The memory block scoped to the area the crew's session works in (its focus).
    const systemPrompt = withRunPrompt(
      await claudeContextFor(services, principal, root.projectId, {
        engine: true,
        focusPath: focus.focusPath,
      }),
      native?.prompt ?? null,
    );
    const started = await startEngineRun(
      {
        env: { db: services.db, key: sealingKey(services), now: services.now },
        actor: actorOf(principal),
        accountsRoot: enginesRoot(services),
        binaries: { ...DEFAULT_BINARIES, 'claude-code': services.config.CLAUDE_CODE_BINARY },
        costs: (recorded) => safeCosts(services, recorded, subagent.id),
        ...(bridge === null ? {} : { toolServer: bridge }),
        ...(systemPrompt === null ? {} : { systemPrompt }),
      },
      {
        engine: 'claude-code',
        timeZone: await personTimeZone(services.db, principal.userId),
        projectId: root.projectId,
        sessionId: subagent.id,
        root: project.dir,
        mode: subagent.mode,
        // The parent's pick (`start_subagent`'s claudeCode); none: Claude Code's own default for the account.
        modelId: choice?.model ?? null,
        ...(choice === null ? {} : { effort: choice.effort }),
        account: { accountId: engine.accountId, billed: engine.billed },
        resumeId: await resumeIdOf(services, owner, subagent.id, engine.accountId),
        context: subagent.ledger,
        message: input,
      },
      {
        sink,
        decide: (card) =>
          waitForPerson(
            services,
            runKey,
            root.id,
            { ...card, target: `${card.target} — asked by ${subagent.title}` },
            filing,
            signal,
          ),
      },
      signal,
    );
    // Its parent's messages while it runs (message_subagent) go to the running claude at once, as a person's steer
    // does to a Claude Code reply (./crew.ts › steerWith).
    const steer = started.steer;
    detachSteer =
      steer === undefined ? null : (crewsOf(services).crewOf(subagent.id)?.steerWith(subagent.id, steer) ?? null);
    summary = await started.done;
    limit = limitOf(summary);
    if (limit === null && summary.state === 'failed')
      summary = { ...summary, error: plainEngineError(engine.label, summary.error) };
  } catch (error) {
    summary = {
      engineSessionId: null,
      state: 'failed',
      error:
        error instanceof EngineRefused
          ? plainEngineError(engine.label, error.reason === 'not-signed-in' ? 'not logged in' : error.message)
          : plainEngineError(engine.label, error instanceof Error ? error.message : null),
      reportedCostUsd: null,
      cards: 0,
    };
  } finally {
    detachSteer?.();
    await bridge?.close();
    await native?.close();
  }
  if (summary.engineSessionId !== null)
    await saveResumeId(services, owner, subagent.id, engine.accountId, summary.engineSessionId);
  const turn: Turn = {
    id: turnId,
    sessionId: subagent.id,
    status: summary.state,
    input,
    steps: finalSteps(null),
    startedAt,
    endedAt: services.now().getTime(),
    error: summary.state === 'failed' ? (summary.error ?? 'the subagent failed') : null,
  };
  await store.saveTurn(turn);
  return { turn, limit };
}
