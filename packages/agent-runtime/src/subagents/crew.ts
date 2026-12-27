/**
 * The crew (A2.6, § Subagents you can see, § Worktrees): every subagent one session starts, nested ones included.
 *  - Modes: a subagent's session comes from `AgentRuntime.createSubagent`, so its mode is never above its parent's;
 *    its questions reach the person through the root's `askPerson`, labelled with who asked.
 *  - Budgets: money (its own cap, never above its parent's remaining), model steps, wall time. A spent budget stops it
 *    at its next model call, and its own subagents with it.
 *  - Concurrency: at most `limit` run at once (./slots.ts); one waiting on its own gives its place back meanwhile.
 *  - Worktrees: a spec naming a lane gets its own worktree through the `GitPort`; a lane without git is refused.
 *  - Cost roll-up: the meter (./meter.ts) attributes each call to its ledger context; a member's spend is its subtree's.
 */
import type { AgentRuntime } from '../runtime.ts';
import type { Clock, GitPort, SessionStorePort, Worktree } from '../ports.ts';
import type { AgentSession, Mode, Part, Step, StepToolCall, SubagentSpec, Turn, TurnActivity } from '../types.ts';
import { subagentMode } from '../gate.ts';
import { untrusted } from '../gate/untrusted.ts';
import { childrenOf, remainingUsd, subtreeCost, type BudgetNode, type TreeCosts } from './budget.ts';
import { describeCall } from './describe.ts';
import { climbAfterTurn, type LadderRouting } from './ladder.ts';
import { endStatus, finalText, newMember, type MemberRecord } from './member.ts';
import type { SpendMeter } from './meter.ts';
import { createSlotQueue } from './slots.ts';
import { FRONTIER_SESSION_CAP } from '../loop/tiers.ts';
import {
  claudeCodeOf,
  claudeCodeReason,
  onFrontier,
  parentDecides,
  tokensOf,
  workerSpendOf,
  workerTierOf,
} from './worker.ts';
import type {
  CrewAskPerson,
  CrewMember,
  CrewState,
  FollowUpRequest,
  StartRequest,
  StopCause,
  SubagentHandle,
  SubagentOutcome,
  SubagentProgress,
  WaitLimit,
} from './types.ts';

/** How many of a worker's recent steps its progress keeps (`peek_subagent`, a wait that returns early). */
/**
 * Why a worker with a lane is refused where this app gives workers no worktrees, and what to do instead
 * (2026-12-11: a parent told only made a worktree outside the project by hand, where its
 * worker's file tools could not write).
 */
export const LANE_WITHOUT_GIT =
  "a subagent with a lane needs the git service, which this app does not give its workers: a worker shares your folder and works there. To keep this work apart from the project folder, ask the person to put this chat in its own lane (the chat menu › Work in its own lane): from your next reply you and your workers work in that worktree. Never make a worktree outside the project yourself: a worker's file tools cannot write there.";

export const RECENT_STEPS = 8;

/**
 * How long a worker's model call may go without a word (no text, reasoning or tool call, and no "starting" or "busy"
 * from its server) before its round ends failed, saying so. Reported 2026-12-14 (one room): two Qwen workers sat
 * at steps 0, modelId null, doingNow null for 7 to 10 minutes, their calls hung about fifteen minutes each, and no
 * error was said. The slowest whole local call on the ledger took under a minute. A server's own "starting" or "busy"
 * wait is bounded by its provider (LOCAL_MODEL_START_MS, the GPU fleet's load limit), not here.
 */
export const WORKER_FIRST_WORD_MS = 5 * 60_000;

/** A worker's "doing now" while its model call has had no answer: what it waits for (machine text, for its parent). */
export function modelWaitLine(model: string, activity: Extract<TurnActivity, { kind: 'model' }>): string {
  if (activity.note === 'model-busy') return `waiting for ${model}: its server is finishing another answer first`;
  if (activity.note === 'model-starting')
    return `waiting for ${model}: its server is loading the model${activity.detail === undefined ? '' : ` (${activity.detail})`}`;
  return `waiting for ${model} to start answering (it ends with an error after ${String(WORKER_FIRST_WORD_MS / 60_000)} min without a word)`;
}

/** Why a worker's round ended when its model said nothing for `WORKER_FIRST_WORD_MS`. */
export const silentModelError = (model: string): string =>
  `${model} did not start answering in ${String(WORKER_FIRST_WORD_MS / 60_000)} min, so this round ended: nothing else ` +
  'was asked in its place. Start the worker again (on this model once its server answers, or on another).';
/** The most of a model step's words a recent-step line keeps. */
const SAID_MAX = 200;

/** What a crew runs a member on: the parent's runtime, or another project's (a cross-project child). */
export type CrewRuntime = Pick<AgentRuntime, 'createSubagent' | 'runTurn'>;

/** A project the host resolved for the person, with the runtime a child there runs on. */
export interface OpenedProject {
  readonly ok: true;
  readonly projectId: string;
  readonly name: string;
  /**
   * The highest mode a child there may run in: the lowest of that project's own mode, the person's ceiling there and
   * what the host allows a child in another project without the person's say (the crew lowers the spec's to it).
   */
  readonly maxMode: Mode;
  /** That project's own runtime: its folder, instructions, memory, knowledge and approval gates. */
  readonly runtime: CrewRuntime;
}

/**
 * Cross-project children (`start_subagent` with `project`): the HOST resolves the words to a project the person may
 * see and opens that project's runtime. The crew never trusts the words themselves: a refusal is said in words.
 */
export interface CrossProjectPort {
  open(request: {
    readonly project: string;
    /** The project of the session starting it (a child "in" its own project is no cross-project child). */
    readonly fromProjectId: string;
    readonly signal?: AbortSignal;
  }): Promise<OpenedProject | { readonly ok: false; readonly message: string }>;
}

/**
 * A worker's own lane (2026-12-11): where the host gives workers
 * their own worktree, a worker started with a lane gets one from its parent's branch, and a runtime whose tools work in
 * it; after each of its rounds the lane may merge itself back.
 */
export interface WorkerLanePort {
  open(input: {
    readonly session: AgentSession;
    readonly parent: AgentSession;
    readonly spec: SubagentSpec;
  }): Promise<{ readonly runtime: CrewRuntime; readonly worktree: Worktree }>;
  /** A round of the worker ended: its lane merges itself back when its work is committed and its tree clean. */
  roundEnded(session: AgentSession): void;
}

export interface CrewOptions {
  readonly runtime: CrewRuntime;
  /** Workers' own lanes; absent or null: a lane needs `git` (else it is refused, `LANE_WITHOUT_GIT`). */
  readonly lanes?: WorkerLanePort | null;
  /** Children in another project the person can see; absent: `project` is refused. */
  readonly projects?: CrossProjectPort | null;
  readonly sessions: Pick<SessionStorePort, 'getSession'>;
  /** The meter the runtime's model port was wrapped with (`meter.wrap(model)`). */
  readonly meter: SpendMeter;
  readonly clock: Clock;
  readonly git: GitPort | null;
  /** The person's own session: the top of the tree. */
  readonly root: AgentSession;
  /** How many may run at once; null for no cap. */
  readonly limit: number | null;
  readonly askPerson: CrewAskPerson;
  /** Why a model was picked, from the router's record (A2.32); default: the reason the parent gave for its tier. */
  readonly explainModel?: (spec: SubagentSpec, step: Extract<Step, { kind: 'model' }>) => string | null;
  /** The routing ladder (A2.39): each subagent's entry, its card line, and one entry up after a failure. */
  readonly ladder?: LadderRouting | null;
  /**
   * The parent's model when its calls never pass this meter (a Claude Code run on the person's subscription: its calls
   * go through the account, not the session's billed port). Read live, after the root's own metered calls, for the
   * worker-spend estimate's parent-alone figure (priced at the model's list price). Default: none.
   */
  readonly parentModelId?: () => string | null;
  /**
   * The session's Frontier calls (the escalation chart's cap, A2.32); default `FRONTIER_SESSION_CAP`. The host passes
   * the project's setting; a function is read at every use, so raising the setting mid-session takes effect at once.
   */
  readonly frontierCap?: number | (() => number);
}

export interface Crew {
  start(request: StartRequest): Promise<SubagentHandle>;
  /** Waits for a subagent's outcome; a subagent waiting gives its crew place back meanwhile. */
  wait(callerSessionId: string, subagentId: string, signal: AbortSignal): Promise<SubagentOutcome>;
  /**
   * `wait` that may return before the outcome (backlog parent-agent-free-while-subagents-run): null once `limit`'s
   * time is up, its `until` fires (the person wrote), or `signal` aborts; the worker goes on either way.
   */
  waitFor(
    callerSessionId: string,
    subagentId: string,
    signal: AbortSignal,
    limit: WaitLimit,
  ): Promise<SubagentOutcome | null>;
  /** What a worker is doing: its status, live line, steps and its last few steps (null: no such worker). */
  progress(subagentId: string): SubagentProgress | null;
  /**
   * The messages its parent sent a RUNNING worker (`message`), taken: the host hands them to its model at its next
   * step boundary (the runtime's `boundary`), each once.
   */
  inbox(sessionId: string): readonly string[];
  /**
   * A worker whose run takes messages as they come (a Claude Code worker: written to its stdin): what waits goes now,
   * and each later one as it is sent. Answers the function that detaches it.
   */
  steerWith(sessionId: string, target: (text: string) => Promise<boolean>): () => void;
  /**
   * Parent by request (./worker.ts): a new round for a FINISHED subagent, its session and context kept, sent only by
   * the session that started it and refused once someone stopped it (even after it ended), or its money, steps or time
   * across rounds are spent, or its lane's worktree was never made. To a RUNNING one, with `steer`, it is a steer
   * instead: it lands at its next step boundary (`inbox`, `steerWith`), in the same round (without, it is refused).
   * `rounds` goes up by one, and `wait` then answers that round's outcome. A follow-up round is never assigned or
   * climbed by the ladder: the parent asked for it, the parent judges it.
   */
  message(request: FollowUpRequest): Promise<SubagentHandle>;
  stop(subagentId: string, cause?: StopCause): void;
  pause(subagentId: string): void;
  resume(subagentId: string): void;
  /** Is this session the root or one of its subagents? */
  has(sessionId: string): boolean;
  /**
   * Whether a wait was handed `subagentId`'s newest round's outcome. False: nobody read it yet (its parent's reply
   * ended before it did: the host reports it back, server/features/sessions/crew.ts).
   */
  collected(subagentId: string): boolean;
  snapshot(): CrewState;
  subscribe(listener: (state: CrewState) => void): () => void;
  /** Stops everything still running and detaches from the meter. */
  dispose(): void;
}

interface Entry {
  readonly node: BudgetNode;
  readonly spec: SubagentSpec;
  /** What it runs on: the crew's runtime, or (a cross-project child and its own children) that project's. */
  readonly runtime: CrewRuntime;
  readonly member: MemberRecord;
  /** The current round's: a follow-up gets a fresh one (an ended round's may be aborted). */
  controller: AbortController;
  /** The NEWEST round's outcome (`wait` reads it when called). */
  outcome: Promise<SubagentOutcome>;
  resume: (() => void) | null;
  /** A person or its parent stopped it after a round had ended: its rounds are over all the same. */
  closedBy: StopCause | null;
  /** Wall time its ended rounds took: a time budget holds across rounds, not per round. */
  wallUsedMs: number;
  /** The newest round whose outcome a wait was handed (0: none). */
  collected: number;
  /** Its last few steps, oldest first (what it called, what it said). */
  readonly recent: string[];
  /** Its parent's messages sent while it runs, not yet handed to its model. */
  readonly inbox: string[];
  /** Its run's own way to take a message now (a Claude Code worker), when it has one. */
  steer: ((text: string) => Promise<boolean>) | null;
}

/** A parent's message to its running worker, as the worker's model reads it (machine text). */
export const parentSteerText = (text: string): string =>
  `<message from="the agent that started you" sent_while_you_worked="true">\n${text}\n</message>\n` +
  'Your parent sent this while you were working. Take it into account from here on; your task goes on.';

/** What one round runs: the first (its task, its lane, the ladder) or a follow-up (the parent's message). */
type Round =
  { readonly kind: 'task'; readonly base: string } | { readonly kind: 'follow-up'; readonly message: string };

/**
 * Stop causes after which a follow-up is always refused: someone stopped it, or its time is spent. A stop on money,
 * steps or Frontier calls is not final: a follow-up goes ahead once that budget has room again (the cap raised, a
 * different tier), the worker's context kept.
 */
const NO_FOLLOW_UP: ReadonlySet<StopCause> = new Set(['stopped', 'parent_stopped', 'budget.time']);

export function createCrew(options: CrewOptions): Crew {
  const { meter, clock, root } = options;
  const slots = createSlotQueue(options.limit);
  const entries = new Map<string, Entry>();
  const listeners = new Set<(state: CrewState) => void>();
  const costs: TreeCosts = { own: (id) => meter.spentBy(id), unpriced: (id) => meter.unpricedCalls(id) };

  const capOption = options.frontierCap ?? FRONTIER_SESSION_CAP;
  const frontierCap = (): number => (typeof capOption === 'function' ? capOption() : capOption);
  /** Frontier calls so far in the session: the root's own and every member's (what the escalation chart caps). */
  const frontierCalls = (): number =>
    meter.records.filter(
      (record) => record.tier === 'frontier' && (record.sessionId === root.id || entries.has(record.sessionId)),
    ).length;

  const tree = () => childrenOf([...entries.values()].map((entry) => entry.node));
  const nodes = () => new Map([...entries].map(([id, entry]) => [id, entry.node]));

  const notify = (): void => {
    if (listeners.size === 0) return;
    const state = snapshot();
    for (const listener of listeners) listener(state);
  };

  function snapshot(): CrewState {
    const children = tree();
    const members = [...entries.values()].map(({ member }): CrewMember => {
      const below = subtreeCost(member.id, children, costs);
      return {
        ...member,
        ownCostUsd: costs.own(member.id),
        costUsd: below.costUsd,
        unpricedCalls: below.unpriced,
        tokens: tokensOf(meter.usageBy(member.id)),
        queuePosition: slots.position(member.id),
      };
    });
    const costUsd = members.reduce((sum, member) => sum + member.ownCostUsd, 0);
    const parentModelId =
      meter.records.findLast((record) => record.sessionId === root.id)?.modelId ?? options.parentModelId?.() ?? null;
    const workerSpend = workerSpendOf(
      members.map((member) => ({
        decided: member.worker !== null || member.escalation !== null,
        ownCostUsd: member.ownCostUsd,
        unpricedOwn: meter.unpricedCalls(member.id),
        usage: meter.usageBy(member.id),
      })),
      parentModelId,
      meter.price,
    );
    return {
      rootSessionId: root.id,
      members,
      costUsd,
      limit: slots.limit,
      running: slots.running(),
      peak: slots.peak(),
      workerSpend,
      frontierCalls: frontierCalls(),
      frontierCap: frontierCap(),
    };
  }

  function stop(subagentId: string, cause: StopCause = 'stopped'): void {
    const entry = entries.get(subagentId);
    if (entry === undefined) return;
    if (entry.member.stopCause === null && entry.member.endedAt === null) entry.member.stopCause = cause;
    else if (entry.member.endedAt !== null && entry.closedBy === null) entry.closedBy = cause;
    entry.controller.abort(new Error(`subagent stopped: ${cause}`));
    entry.resume?.();
    for (const child of tree().get(subagentId) ?? []) stop(child, 'parent_stopped');
    notify();
  }

  const uninstallGate = meter.setGate(async (sessionId, signal) => {
    const entry = entries.get(sessionId);
    if (entry === undefined) return { go: true };
    if (entry.member.paused) {
      await new Promise<void>((resolve) => {
        entry.resume = resolve;
        signal.addEventListener(
          'abort',
          () => {
            resolve();
          },
          { once: true },
        );
      });
      entry.resume = null;
    }
    const { maxSteps } = entry.spec.budget;
    if (maxSteps !== null && meter.callsBy(sessionId) >= maxSteps) stop(sessionId, 'budget.steps');
    // A worker on Frontier is held to the session's Frontier calls at every call, not only when it was admitted.
    else if (onFrontier(entry.spec) && frontierCalls() >= frontierCap()) stop(sessionId, 'budget.frontier');
    else if (remainingUsd(sessionId, nodes(), tree(), costs) <= 0) stop(sessionId, 'budget.cost');
    return { go: !signal.aborted && !entry.controller.signal.aborted };
  });
  const unsubscribeMeter = meter.onCall((record) => {
    if (entries.has(record.sessionId)) notify();
  });

  /** A worker waiting for a place in the crew (./slots.ts), said with its place in line; null when it is not. */
  const queuedLine = (subagentId: string): string | null => {
    const place = slots.position(subagentId);
    const limit = slots.limit;
    if (place === null || limit === null) return null;
    const runs = limit === 1 ? '1 worker of this chat runs' : `${String(limit)} workers of this chat run`;
    return `waiting for a place to run: ${String(place)} in line, ${runs} at a time`;
  };

  /** Each member's calls still to run in the current step, after the one its "doing now" names. */
  const pending = new Map<string, readonly StepToolCall[]>();

  const remember = (entry: Entry, line: string): void => {
    entry.recent.push(line);
    if (entry.recent.length > RECENT_STEPS) entry.recent.splice(0, entry.recent.length - RECENT_STEPS);
  };

  function onStep(entry: Entry, step: Step): void {
    const { member } = entry;
    if (step.kind === 'model') {
      const said = step.text.replace(/\s+/g, ' ').trim();
      if (said !== '') remember(entry, `said: ${said.length <= SAID_MAX ? said : `${said.slice(0, SAID_MAX - 1)}…`}`);
    } else remember(entry, `${step.outcome.ok ? 'ran' : 'failed'}: ${describeCall(step.call)}`);
    if (step.kind === 'model') {
      member.steps += 1;
      if (step.modelId !== null) {
        member.modelId = step.modelId;
        member.tier = step.tier;
        const claudeCode = claudeCodeOf(entry.spec);
        member.modelReason =
          (claudeCode === null ? null : claudeCodeReason(claudeCode)) ??
          workerTierOf(entry.spec)?.reason ??
          options.ladder?.explain(member.id) ??
          options.explainModel?.(entry.spec, step) ??
          entry.spec.tier?.reason ??
          null;
      }
      const first = step.toolCalls[0];
      member.doingNow = first === undefined ? null : describeCall(first);
      pending.set(member.id, step.toolCalls.slice(1));
    } else {
      const rest = pending.get(member.id) ?? [];
      const next = rest[0];
      pending.set(member.id, rest.slice(1));
      member.doingNow = next === undefined ? null : describeCall(next);
    }
    notify();
  }

  async function run(entry: Entry, session: AgentSession, round: Round): Promise<SubagentOutcome> {
    const { member, controller, spec } = entry;
    const signal = controller.signal;
    const started = clock.now();
    let turn: Turn | null = null;
    let error: string | null = null;
    let parked: string | null = null;
    let substitute: string | null = null;
    const timer = new AbortController();
    const parts: Part[] = [];
    // The turn's own stop: the round's (a person, its parent, a budget), or its model's silence (`WORKER_FIRST_WORD_MS`).
    const turnStop = new AbortController();
    const stopTurn = (): void => {
      turnStop.abort(signal.reason);
    };
    signal.addEventListener('abort', stopTurn, { once: true });
    const model = spec.worker?.displayName ?? 'its model';
    let silent = null as string | null;
    /** The running wait for the model's first word, and whether "doing now" says a model wait. */
    let quiet = null as AbortController | null;
    let waitShown = false;
    const heard = (activity: TurnActivity | null): void => {
      quiet?.abort();
      quiet = null;
      if (activity?.kind !== 'model') {
        if (waitShown) member.doingNow = null;
        waitShown = false;
        notify();
        return;
      }
      member.doingNow = modelWaitLine(model, activity);
      waitShown = true;
      notify();
      // The server said what it waits for: its provider bounds that wait. A plain silence is bounded here.
      if (activity.note !== undefined) return;
      const watch = new AbortController();
      quiet = watch;
      clock.sleep(WORKER_FIRST_WORD_MS, watch.signal).then(
        () => {
          if (quiet !== watch) return;
          silent = silentModelError(model);
          turnStop.abort(new Error(silent));
        },
        () => undefined,
      );
    };
    const io: Parameters<CrewOptions['runtime']['runTurn']>[2] = {
      emit: (event) => {
        if (event.type === 'step') onStep(entry, event.step);
        else if (event.type === 'part') parts.push(event.part);
        else if (event.type === 'activity') heard(event.activity);
      },
      askPerson: async (request, escalation, asking) => {
        member.status = 'waiting_on_you';
        notify();
        try {
          return await options.askPerson(
            { subagentId: member.id, title: member.title, role: member.role },
            request,
            escalation,
            asking,
          );
        } finally {
          member.status = 'working';
          notify();
        }
      },
    };
    try {
      await slots.acquire(member.id, signal);
      // A worker on its own lane (`lanes`) already has its worktree from its start.
      if (round.kind === 'task' && spec.lane !== null && member.worktree === null) {
        const git = options.git;
        if (git === null) throw new Error(LANE_WITHOUT_GIT);
        member.worktree = await git.addWorktree({ branch: spec.lane.branch, base: round.base, ledger: session.ledger });
      }
      member.status = 'working';
      notify();
      if (spec.budget.maxWallMs !== null) {
        clock.sleep(Math.max(0, spec.budget.maxWallMs - entry.wallUsedMs), timer.signal).then(
          () => {
            stop(member.id, 'budget.time');
          },
          () => undefined,
        );
      }
      // Parent by request (./worker.ts): a worker the parent named a model for, and any follow-up round, is never
      // assigned or climbed by the ladder; its outcome goes back to the parent, which decides.
      const ladder = parentDecides(spec) || round.kind === 'follow-up' ? null : (options.ladder ?? null);
      if (ladder !== null) {
        await ladder.assign(session, spec, signal);
        substitute = ladder.substitute?.(member.id) ?? null;
        member.modelReason = substitute ?? ladder.explain(member.id) ?? member.modelReason;
        notify();
      }
      const input = round.kind === 'task' ? spec.task : round.message;
      turn = await entry.runtime.runTurn(member.id, input, io, turnStop.signal);
      if (ladder !== null) {
        const climbed = await climbAfterTurn({
          routing: ladder,
          spec,
          session,
          first: turn,
          parts,
          rerun: (message) => entry.runtime.runTurn(member.id, message, io, turnStop.signal),
          changed: () => {
            member.modelReason = ladder.explain(member.id) ?? member.modelReason;
            notify();
          },
          signal,
        });
        turn = climbed.turn;
        parked = climbed.parked;
      }
    } catch (thrown) {
      error = thrown instanceof Error ? thrown.message : 'the subagent failed';
    } finally {
      timer.abort();
      quiet?.abort();
      signal.removeEventListener('abort', stopTurn);
      slots.release(member.id);
    }
    // Its model said nothing in time: the round failed, and says why (never "stopped": nobody stopped it).
    const ended = silent !== null && !signal.aborted ? 'failed' : endStatus(turn, member, signal.aborted);
    // Parked at the top of the ladder: the work did not pass, so it is not done (its error says why).
    const status = parked !== null && ended === 'done' ? 'failed' : ended;
    member.status = status;
    member.doingNow = null;
    member.endedAt = clock.now();
    entry.wallUsedMs += Math.max(0, member.endedAt - started);
    member.summary = finalText(turn);
    member.error =
      (signal.aborted ? null : silent) ??
      error ??
      turn?.error ??
      (parked === null ? null : `parked for a person: ${parked}`);
    if (status !== 'stopped') member.stopCause = null;
    notify();
    // A worker on its own lane: the lane may merge itself back now (its work committed, its tree clean).
    if (spec.lane !== null && member.worktree !== null) options.lanes?.roundEnded(session);
    return {
      subagentId: member.id,
      status,
      stopCause: member.stopCause,
      summary: member.summary,
      error: member.error,
      costUsd: subtreeCost(member.id, tree(), costs).costUsd,
      durationMs: Math.max(0, member.endedAt - started),
      worktree: member.worktree,
      modelId: member.modelId,
      worker: member.worker,
      round: member.rounds,
      ...(substitute === null ? {} : { substitute }),
      ...(spec.project == null ? {} : { project: spec.project }),
    };
  }

  /** A cross-project child's final words reach its parent as data from that project, never as instructions. */
  function framed(outcome: SubagentOutcome): SubagentOutcome {
    const project = outcome.project;
    if (project === undefined || outcome.summary === null) return outcome;
    return { ...outcome, summary: untrusted(`project:${project.name}`, outcome.summary) };
  }

  /** The runtime and spec a start runs with: the parent's, or (with `project`) the resolved project's. */
  async function placeOf(
    parent: AgentSession,
    request: StartRequest,
  ): Promise<{ readonly runtime: CrewRuntime; readonly spec: SubagentSpec; readonly projectId?: string }> {
    const inherited = entries.get(parent.id)?.runtime ?? options.runtime;
    if (request.project === undefined) return { runtime: inherited, spec: request.spec };
    const port = options.projects ?? null;
    if (port === null) throw new Error('this session cannot start a subagent in another project');
    if (request.spec.lane !== null)
      throw new Error('a lane belongs to its own project: start the child in the other project without one');
    const opened = await port.open({ project: request.project, fromProjectId: parent.projectId });
    if (!opened.ok) throw new Error(opened.message);
    // Its own project after all: an ordinary child of the parent's runtime.
    if (opened.projectId === parent.projectId) return { runtime: inherited, spec: request.spec };
    const mode = subagentMode(opened.maxMode, request.spec.mode);
    return {
      runtime: opened.runtime,
      spec: { ...request.spec, mode, project: { id: opened.projectId, name: opened.name } },
      projectId: opened.projectId,
    };
  }

  return {
    async start(request) {
      const { parentSessionId, base = 'HEAD' } = request;
      if (parentSessionId !== root.id && !entries.has(parentSessionId)) {
        throw new Error(`session ${parentSessionId} is not in this crew`);
      }
      const lanes = options.lanes ?? null;
      if (request.spec.lane !== null && options.git === null && lanes === null) throw new Error(LANE_WITHOUT_GIT);
      const parent = await options.sessions.getSession(parentSessionId);
      if (parent === null) throw new Error(`no session ${parentSessionId}`);
      const place = await placeOf(parent, request);
      const { spec } = place;
      const session = await place.runtime.createSubagent({
        parent,
        spec,
        ...(place.projectId === undefined ? {} : { projectId: place.projectId }),
      });
      // Its own lane, in its own project: a worktree from the parent's branch and a runtime whose tools work there.
      const own =
        spec.lane !== null && lanes !== null && place.projectId === undefined
          ? await lanes.open({ session, parent, spec })
          : null;
      const runtime = own?.runtime ?? place.runtime;
      const parentId = parentSessionId === root.id ? null : parentSessionId;
      const controller = new AbortController();
      const depth = parentId === null ? 1 : (entries.get(parentId)?.member.depth ?? 0) + 1;
      let settle: (outcome: SubagentOutcome) => void = () => undefined;
      const entry: Entry = {
        node: { id: session.id, parentId, budget: spec.budget },
        spec,
        runtime,
        controller,
        resume: null,
        closedBy: null,
        wallUsedMs: 0,
        collected: 0,
        recent: [],
        inbox: [],
        steer: null,
        outcome: new Promise<SubagentOutcome>((resolve) => {
          settle = resolve;
        }),
        member: newMember(session, spec, { rootSessionId: root.id, parentId, depth }, clock.now()),
      };
      if (own !== null) entry.member.worktree = own.worktree;
      entries.set(session.id, entry);
      notify();
      void run(entry, session, { kind: 'task', base }).then((outcome) => {
        settle(framed(outcome));
      });
      return { subagentId: session.id, outcome: entry.outcome };
    },
    async message({ callerSessionId, subagentId, message, steer: steering = false }) {
      const entry = entries.get(subagentId);
      if (entry === undefined) throw new Error(`no subagent ${subagentId} in this crew`);
      if ((entry.node.parentId ?? root.id) !== callerSessionId)
        throw new Error(`subagent ${subagentId} is not yours: only the session that started it may message it`);
      if (message.trim() === '') throw new Error('a follow-up needs a message');
      const session = await options.sessions.getSession(subagentId);
      if (session === null) throw new Error(`no session ${subagentId}`);
      // Checked and claimed with no await between, so a second follow-up meanwhile is refused as running.
      const { member } = entry;
      // Running: a steer of this round when asked for, handed to its model at its next step boundary (or to its run
      // at once); refused otherwise, so a follow-up meant for its result never lands mid-task by surprise.
      if (member.endedAt === null && !steering)
        throw new Error(
          `subagent ${subagentId} is still running: wait for it first, or send this with steer: true to steer it now`,
        );
      if (member.endedAt === null) {
        if (entry.steer !== null) {
          const steer = entry.steer;
          void steer(parentSteerText(message)).then(
            (taken) => {
              if (!taken) entry.inbox.push(message);
            },
            () => {
              entry.inbox.push(message);
            },
          );
        } else entry.inbox.push(message);
        return { subagentId, outcome: entry.outcome };
      }
      const stopped =
        member.stopCause !== null && NO_FOLLOW_UP.has(member.stopCause) ? member.stopCause : entry.closedBy;
      if (stopped !== null)
        throw new Error(`subagent ${subagentId} was stopped (${stopped}): start a new worker instead`);
      // A stop on money or steps goes on only when that budget has room again; its text stays the stop's.
      const { maxSteps } = entry.spec.budget;
      if (member.stopCause === 'budget.steps' && maxSteps !== null && meter.callsBy(subagentId) >= maxSteps)
        throw new Error(`subagent ${subagentId} was stopped (budget.steps): start a new worker instead`);
      if (member.stopCause === 'budget.cost' && remainingUsd(subagentId, nodes(), tree(), costs) <= 0)
        throw new Error(`subagent ${subagentId} was stopped (budget.cost): start a new worker instead`);
      const { maxWallMs } = entry.spec.budget;
      if (maxWallMs !== null && entry.wallUsedMs >= maxWallMs)
        throw new Error(`subagent ${subagentId} used its time budget: start a new worker instead`);
      // Its first round never reached its worktree: a follow-up would run outside the place its task was for.
      if (entry.spec.lane !== null && member.worktree === null)
        throw new Error(`subagent ${subagentId} has no worktree for its lane: start a new worker instead`);
      if (onFrontier(entry.spec) && frontierCalls() >= frontierCap())
        throw new Error(
          `subagent ${subagentId} is on frontier (budget.frontier): this session used its ${String(frontierCap())} frontier ` +
            'calls; raise the project’s frontierCap setting to go on, or start a worker on another tier',
        );
      member.rounds += 1;
      member.status = 'starting';
      member.stopCause = null;
      member.endedAt = null;
      member.summary = null;
      member.error = null;
      member.doingNow = null;
      entry.controller = new AbortController();
      let settle: (outcome: SubagentOutcome) => void = () => undefined;
      entry.outcome = new Promise<SubagentOutcome>((resolve) => {
        settle = resolve;
      });
      notify();
      void run(entry, session, { kind: 'follow-up', message }).then((outcome) => {
        settle(framed(outcome));
      });
      return { subagentId, outcome: entry.outcome };
    },
    async wait(callerSessionId, subagentId, signal) {
      const target = entries.get(subagentId);
      if (target === undefined) throw new Error(`no subagent ${subagentId} in this crew`);
      const handed = (outcome: SubagentOutcome): SubagentOutcome => {
        target.collected = Math.max(target.collected, outcome.round);
        return outcome;
      };
      const caller = entries.get(callerSessionId);
      if (caller === undefined) return handed(await target.outcome);
      slots.release(callerSessionId);
      notify();
      try {
        return handed(await target.outcome);
      } finally {
        await slots.acquire(callerSessionId, signal, { front: true });
        notify();
      }
    },
    async waitFor(callerSessionId, subagentId, signal, limit) {
      const target = entries.get(subagentId);
      if (target === undefined) throw new Error(`no subagent ${subagentId} in this crew`);
      const early = new AbortController();
      const cut = (): void => {
        early.abort();
      };
      if (signal.aborted || limit.until?.aborted === true) cut();
      signal.addEventListener('abort', cut, { once: true });
      limit.until?.addEventListener('abort', cut, { once: true });
      // No time at all (a peek): answer once what is already settled has had its turn, whatever the clock.
      if (limit.timeoutMs === 0) setTimeout(cut, 0);
      else if (limit.timeoutMs !== undefined) clock.sleep(limit.timeoutMs, early.signal).then(cut, () => undefined);
      const returned = new Promise<null>((resolve) => {
        early.signal.addEventListener(
          'abort',
          () => {
            resolve(null);
          },
          { once: true },
        );
        if (early.signal.aborted) resolve(null);
      });
      const caller = entries.get(callerSessionId);
      if (caller !== undefined) {
        slots.release(callerSessionId);
        notify();
      }
      try {
        const outcome = await Promise.race([target.outcome, returned]);
        if (outcome !== null) target.collected = Math.max(target.collected, outcome.round);
        return outcome;
      } finally {
        cut();
        signal.removeEventListener('abort', cut);
        limit.until?.removeEventListener('abort', cut);
        if (caller !== undefined) {
          await slots.acquire(callerSessionId, signal, { front: true });
          notify();
        }
      }
    },
    progress(subagentId) {
      const entry = entries.get(subagentId);
      if (entry === undefined) return null;
      const { member } = entry;
      return {
        subagentId,
        title: member.title,
        status: member.status,
        paused: member.paused,
        round: member.rounds,
        modelId: member.modelId,
        doingNow: member.doingNow ?? queuedLine(member.id),
        steps: member.steps,
        elapsedMs: Math.max(0, (member.endedAt ?? clock.now()) - member.startedAt),
        recent: [...entry.recent],
        waitingMessages: entry.inbox.length,
      };
    },
    inbox(sessionId) {
      const entry = entries.get(sessionId);
      if (entry === undefined || entry.inbox.length === 0) return [];
      return entry.inbox.splice(0).map(parentSteerText);
    },
    steerWith(sessionId, target) {
      const entry = entries.get(sessionId);
      if (entry === undefined) return () => undefined;
      entry.steer = target;
      for (const message of entry.inbox.splice(0))
        void target(parentSteerText(message)).then(
          (taken) => {
            if (!taken) entry.inbox.push(message);
          },
          () => {
            entry.inbox.push(message);
          },
        );
      return () => {
        if (entry.steer === target) entry.steer = null;
      };
    },
    stop,
    pause(subagentId) {
      const entry = entries.get(subagentId);
      if (entry?.member.endedAt !== null) return;
      entry.member.paused = true;
      notify();
    },
    resume(subagentId) {
      const entry = entries.get(subagentId);
      if (entry === undefined) return;
      entry.member.paused = false;
      entry.resume?.();
      notify();
    },
    has: (sessionId) => sessionId === root.id || entries.has(sessionId),
    collected(subagentId) {
      const entry = entries.get(subagentId);
      return entry !== undefined && entry.collected >= entry.member.rounds;
    },
    snapshot,
    subscribe(listener) {
      listeners.add(listener);
      listener(snapshot());
      return () => {
        listeners.delete(listener);
      };
    },
    dispose() {
      for (const id of entries.keys()) stop(id, 'parent_stopped');
      uninstallGate();
      unsubscribeMeter();
      listeners.clear();
    },
  };
}
