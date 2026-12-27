/**
 * A server session's crew (A2.6, A2.7, A2.33): every subagent one reply's agent starts, nested ones included, run by
 * `@cuckcode/agent-runtime/subagents` inside the server's live turn, and the transport the Code tab's crew bar reads:
 *
 *  - `listCodeSubagents` answers the crew as it is now (or as the last reply left it: the bar keeps how each ended);
 *  - every change goes out as a `code.crew` realtime event to the session's person (ephemeral, coalesced to one per
 *    `PUBLISH_MS`; the list is whole, so a missed one is healed by the next or by a refetch);
 *  - `actOnCodeSubagent` is a crew card's pause, resume or stop;
 *  - a crew outlives its reply (backlog killed-background-work): the reply's end stops none of its workers, a later
 *    reply reaches them by id, and the reply's tool host stays open for them until the last has ended.
 *
 * The model line on each card comes from A2.32's routing record (`routeSubagent`): the same record sets the tier
 * each of its model calls asks for. Its spend is metered per ledger context (the billed port still bills the call).
 *
 * Subagents share the reply's tool host. Their runtime gets a view of it that neither switches its mode nor
 * replaces who answers its permission prompts: the host stays in the parent's mode (a subagent is never above its
 * parent), and a prompt from it surfaces in the parent's reply like the parent's own. A subagent's own questions
 * through the runtime's gate also surface in the parent, labelled with who asked. Its own sandbox and worktree arrive
 * with a lane (CC12's git service behind the same `GitPort`).
 */
import type { AgentSession, ToolHostPort } from '@cuckcode/agent-runtime';
import {
  workerCardOf,
  type Crew,
  type CrewAskPerson,
  type CrewMember,
  type CrewState,
} from '@cuckcode/agent-runtime/subagents';
import type { SubagentChecks, SubagentList, SubagentNode } from '../../../src/api/contract/index.ts';
import type { AppServices } from '../../core/module.ts';
import { crewRecordsOf } from './crew-records.ts';
import { queueReportBack, type WorkerReport } from './crew-report-back.ts';
import type { SessionOwner } from './store.ts';

/** How many of a session's subagents may run at once (§ Subagents you can see: "4 of 6 allowed"). */
export const CREW_LIMIT = 6;
/** Crew changes are coalesced to at most one realtime event per this many milliseconds. */
export const PUBLISH_MS = 150;
/** Workers that end within this many milliseconds of each other after their reply report back in one turn. */
export const REPORT_MS = 1_000;

/** Hands workers' outcomes nobody waited for to their session (./crew-report-back.ts; a test's own). */
export type ReportBack = (owner: SessionOwner, rootId: string, reports: readonly WorkerReport[]) => Promise<unknown>;

const iso = (at: number | null): string | null => (at === null ? null : new Date(at).toISOString());

/** One crew member as its card draws it (the contract's `SubagentNode`), with its task's planned checks if any. */
export function subagentNodeOf(member: CrewMember, checks: SubagentChecks | null = null): SubagentNode {
  return {
    subagentId: member.id,
    sessionId: member.id,
    parentId: member.parentId,
    role: member.role,
    title: member.title,
    mode: member.mode,
    modelId: member.modelId,
    modelReason: member.modelReason,
    status: member.status,
    doingNow: member.doingNow,
    progress: null,
    queuePosition: member.queuePosition,
    machineId: null,
    // With an unpriced call in it the figure is a floor; the card still shows it.
    costUsd: member.costUsd,
    startedAt: new Date(member.startedAt).toISOString(),
    endedAt: iso(member.endedAt),
    supervisor: null,
    paused: member.paused,
    checks,
    worker: workerCardOf(member),
  };
}

/** Each subagent's planned checks, by its id (A2b.16: filled as its task is planned). */
export type CrewChecks = ReadonlyMap<string, SubagentChecks>;

export function subagentListOf(state: CrewState | null, checks: CrewChecks = new Map()): SubagentList {
  if (state === null) return { data: [], allowed: null, workerSpend: null };
  return {
    data: state.members.map((member) => subagentNodeOf(member, checks.get(member.id) ?? null)),
    allowed: state.limit,
    workerSpend: state.workerSpend,
  };
}

/**
 * The view of the reply's tool host a subagent's runtime gets: calls pass through; a mode switch and a permission
 * handler of its own are not taken (the parent's stay in force, see above).
 */
export function sharedToolHost(host: ToolHostPort | null): ToolHostPort | null {
  if (host === null) return null;
  return {
    hello: () => host.hello(),
    call: (call, options) => host.call(call, options),
    setMode: () => Promise.resolve(),
    onPermissionRequest: () => () => undefined,
  };
}

/** A subagent's question as the parent's reply shows it: the request, labelled with who asked. */
export function labelledAsk(
  ask: (
    request: Parameters<CrewAskPerson>[1],
    escalation: string | null,
    signal: AbortSignal,
  ) => ReturnType<CrewAskPerson>,
): CrewAskPerson {
  return (askedBy, request, escalation, signal) =>
    ask({ ...request, target: `${request.target} — asked by ${askedBy.title}` }, escalation, signal);
}

interface Entry {
  readonly rootId: string;
  readonly owner: SessionOwner;
  crew: Crew | null;
  last: CrewState | null;
  /**
   * Its reply ended. Its workers still running go on under the session (backlog killed-background-work): later replies
   * reach them (`crewOf` with a worker's id), and the crew is let go once every member has ended.
   */
  closing: boolean;
  unsubscribe: (() => void) | null;
  /** Each subagent's planned checks (A2b.16), shown on its card. */
  readonly checks: Map<string, SubagentChecks>;
  /** What waits for it to be let go: the reply's tool host and project files, held while its workers use them. */
  readonly idle: (() => void)[];
  /** Each top-level worker's round already seen ended after the reply (reported back, or waited for). */
  readonly seen: Map<string, number>;
  /** Workers the person's Stop stopped: they never report back (a report would start the chat again). */
  readonly silenced: Set<string>;
}

const allEnded = (state: CrewState): boolean => state.members.every((member) => member.endedAt !== null);

/**
 * A session's crews: the running reply's, and every earlier reply's whose workers still run. A crew's lifetime is the
 * session's, not the reply's: a reply ending stops none of its workers (a person's stop on a card, a budget, or the
 * session's close or delete does).
 */
export class SessionCrews {
  readonly #services: AppServices;
  /** By the session at the top of the tree: its crews, oldest first (the last is the running reply's, if one runs). */
  readonly #entries = new Map<string, Entry[]>();
  readonly #timers = new Map<string, ReturnType<typeof setTimeout>>();
  /** By session: the workers waiting to be reported back together. */
  readonly #reports = new Map<string, { readonly owner: SessionOwner; readonly workers: WorkerReport[] }>();
  readonly #report: ReportBack;

  constructor(services: AppServices, report?: ReportBack) {
    this.#services = services;
    this.#report = report ?? ((owner, rootId, reports) => queueReportBack(services, owner, rootId, reports));
  }

  /**
   * Workers of an ended reply that ended now: each one nobody waited for (a later reply may wait for it at once, so
   * this looks after the outcome was handed) reports back to the session (./crew-report-back.ts).
   */
  #endedAfterReply(entry: Entry, crew: Crew, state: CrewState): void {
    for (const member of state.members) {
      if (member.parentId !== null || member.endedAt === null || entry.seen.get(member.id) === member.rounds) continue;
      entry.seen.set(member.id, member.rounds);
      if (entry.silenced.has(member.id)) continue;
      setTimeout(() => {
        if (!crew.collected(member.id)) this.#queueReport(entry, member);
      }, 0);
    }
  }

  #queueReport(entry: Entry, worker: WorkerReport): void {
    const waiting = this.#reports.get(entry.rootId);
    if (waiting !== undefined) {
      waiting.workers.push(worker);
      return;
    }
    this.#reports.set(entry.rootId, { owner: entry.owner, workers: [worker] });
    setTimeout(() => {
      const batch = this.#reports.get(entry.rootId);
      this.#reports.delete(entry.rootId);
      if (batch === undefined) return;
      this.#report(batch.owner, entry.rootId, batch.workers).catch((error: unknown) => {
        this.#services.log.warn(
          { err: error, sessionId: entry.rootId },
          'sessions: a worker’s report back was not queued',
        );
      });
    }, REPORT_MS);
  }

  /** The session's crews as one list: every crew's members, the running reply's cap and worker spend. */
  #listOf(rootId: string): SubagentList {
    const entries = this.#entries.get(rootId) ?? [];
    const lists = entries.map((entry) => subagentListOf(entry.crew?.snapshot() ?? entry.last, entry.checks));
    const newest = lists.at(-1) ?? { data: [], allowed: null, workerSpend: null };
    return { data: lists.flatMap((list) => list.data), allowed: newest.allowed, workerSpend: newest.workerSpend };
  }

  #schedule(rootId: string): void {
    if (this.#timers.has(rootId)) return;
    this.#timers.set(
      rootId,
      setTimeout(() => {
        this.#publish(rootId);
      }, PUBLISH_MS),
    );
  }

  #publish(rootId: string): void {
    const timer = this.#timers.get(rootId);
    if (timer !== undefined) clearTimeout(timer);
    this.#timers.delete(rootId);
    const owner = this.#entries.get(rootId)?.at(-1)?.owner;
    if (owner === undefined) return;
    this.#services.hooks
      .publishRealtime(
        this.#services.db,
        { users: [owner.userId] },
        { type: 'code.crew', sessionId: rootId, crew: this.#listOf(rootId) },
        { ephemeral: true },
      )
      .catch((error: unknown) => {
        this.#services.log.warn({ err: error, sessionId: rootId }, 'sessions: a crew change was not sent');
      });
  }

  /**
   * The crew of `root`'s reply from now on, published as it changes. An earlier reply's crew whose workers still run
   * stays beside it; one whose workers have all ended is dropped from the list.
   */
  attach(root: AgentSession, owner: SessionOwner, crew: Crew): void {
    void this.detach(root.id);
    const entry: Entry = {
      rootId: root.id,
      owner,
      crew,
      last: null,
      closing: false,
      unsubscribe: null,
      checks: new Map(),
      idle: [],
      seen: new Map(),
      silenced: new Set(),
    };
    const kept = (this.#entries.get(root.id) ?? []).filter((earlier) => earlier.crew !== null);
    this.#entries.set(root.id, [...kept, entry]);
    entry.unsubscribe = crew.subscribe((state) => {
      entry.last = state;
      if (entry.closing) this.#endedAfterReply(entry, crew, state);
      if (entry.closing && allEnded(state)) {
        this.#letGo(entry);
        return;
      }
      this.#schedule(root.id);
    });
  }

  /** Every crew of every session, newest first. */
  #all(): Entry[] {
    return [...this.#entries.values()].flatMap((entries) => [...entries].reverse());
  }

  #find(subagentId: string): { readonly entry: Entry; readonly member: CrewMember } | null {
    for (const entry of this.#all()) {
      const member = (entry.crew?.snapshot() ?? entry.last)?.members.find((candidate) => candidate.id === subagentId);
      if (member !== undefined) return { entry, member };
    }
    return null;
  }

  /**
   * Whether the parent chose `subagentId`'s model: a worker it named or escalated to (`member.worker`,
   * `member.escalation`), or a ladder entry it named (`member.entry`). Such a worker's calls keep that model when the
   * reply is pinned to the person's pick (./hosting.ts › `helperOnPick`): the parent was told to have that model do the
   * work. 2026-12-04: a named entry did not count, so designers started with entry claude-opus-5-5 in a reply pinned
   * to GLM 5.3 Flash all ran on GLM, silently.
   */
  parentChose(subagentId: string): boolean {
    const member = this.#find(subagentId)?.member;
    return member !== undefined && (member.worker !== null || member.escalation !== null || member.entry !== undefined);
  }

  /**
   * Whether `modelId` is the model the parent named for `subagentId`: the worker's named model, the model an escalation
   * named, or (a ladder entry it named) the entry's model the ladder runs it on. Such a worker's own calls are held to
   * that model, never the chain's next one (./hosting.ts › `parentNamed`).
   */
  parentNamed(subagentId: string, modelId: string): boolean {
    const member = this.#find(subagentId)?.member;
    if (member === undefined) return false;
    return member.worker?.modelId === modelId || member.escalation?.toModelId === modelId || member.entry !== undefined;
  }

  /** A subagent's task was planned (A2b.16): its card shows the checks from the next change on. */
  setChecks(rootId: string, subagentId: string, checks: SubagentChecks): void {
    const entry = this.#find(subagentId)?.entry ?? this.#entries.get(rootId)?.at(-1);
    if (entry?.rootId !== rootId) return;
    entry.checks.set(subagentId, checks);
    if (entry.last !== null) this.#schedule(rootId);
  }

  /**
   * The reply ended: its workers still running go on under the session, and the list keeps how each ends. Resolves
   * once every one has ended and the crew is let go (what the reply holds for them closes then).
   */
  detach(rootId: string): Promise<void> {
    const entry = this.#entries.get(rootId)?.findLast((candidate) => !candidate.closing && candidate.crew !== null);
    if (entry?.crew == null) return Promise.resolve();
    entry.closing = true;
    const idle = new Promise<void>((resolve) => {
      entry.idle.push(resolve);
    });
    const state = entry.crew.snapshot();
    // What ended while the reply ran was its to wait for: only what ends after it is reported back.
    for (const member of state.members) if (member.endedAt !== null) entry.seen.set(member.id, member.rounds);
    if (allEnded(state)) {
      entry.last = state;
      this.#letGo(entry);
    }
    return idle;
  }

  #letGo(entry: Entry): void {
    const crew = entry.crew;
    if (crew === null) return;
    entry.crew = null;
    entry.unsubscribe?.();
    entry.unsubscribe = null;
    crew.dispose();
    for (const resolve of entry.idle.splice(0)) resolve();
    this.#publish(entry.rootId);
  }

  /**
   * The session is closed or deleted: every worker of its crews still running is stopped (they end, and their crews
   * are let go as they do).
   */
  stopSession(rootId: string): void {
    for (const entry of this.#entries.get(rootId) ?? []) {
      const crew = entry.crew;
      if (crew === null) continue;
      for (const member of crew.snapshot().members)
        if (member.endedAt === null && member.parentId === null) crew.stop(member.id, 'parent_stopped');
    }
  }

  /**
   * The subagent tools' directory. With `subagentId`: the crew of `sessionId`'s tree that has that worker, in any
   * reply of the session (a later reply waits for, follows up or asks after an earlier reply's worker). Without: the
   * crew `sessionId` starts workers in, which for the session itself is its running reply's. Never another tree's: the
   * caller must be in the crew (its root or one of its members).
   */
  crewOf(sessionId: string, subagentId?: string): Crew | null {
    for (const entry of this.#all()) {
      const crew = entry.crew;
      if (crew?.has(sessionId) !== true) continue;
      if (subagentId !== undefined ? crew.has(subagentId) : !entry.closing || sessionId !== entry.rootId) return crew;
    }
    return null;
  }

  /**
   * The person's Stop (2026-12-13; on this app's agent its
   * workers ran on after the reply and each one's report started the chat again): every worker still running in the
   * session's crews is stopped, and none of them reports back. Answers how many were stopped.
   */
  stopForPerson(rootId: string): number {
    let stopped = 0;
    for (const entry of this.#entries.get(rootId) ?? []) {
      const crew = entry.crew;
      if (crew === null) continue;
      for (const member of crew.snapshot().members) {
        if (member.endedAt !== null) continue;
        entry.silenced.add(member.id);
        if (member.parentId !== null) continue;
        crew.stop(member.id);
        stopped += 1;
      }
    }
    return stopped;
  }

  /**
   * What the reply's end does to the workers still running, said in the reply as it ends (null: none runs). Its
   * top-level workers only: a nested one goes with its parent.
   */
  endingNote(rootId: string): string | null {
    const crew = this.#entries.get(rootId)?.findLast((entry) => !entry.closing)?.crew ?? null;
    if (crew === null) return null;
    const running = crew.snapshot().members.filter((member) => member.endedAt === null && member.parentId === null);
    if (running.length === 0) return null;
    const names = running.map(
      (member) => `“${member.title}” (${member.role}${member.modelId === null ? '' : `, ${member.modelId}`})`,
    );
    return running.length === 1
      ? `A worker is still running and goes on in the background after this reply: ${names.join('')}. Its result ` +
          'comes back to this chat when it finishes; its card shows what it does, and stops it if it is no longer needed.'
      : `${String(running.length)} workers are still running and go on in the background after this reply: ` +
          `${names.join(', ')}. Their results come back to this chat as they finish; their cards show what they do, ` +
          'and stop one if it is no longer needed.';
  }

  /**
   * `listCodeSubagents`: the session's crews in memory (as they are now, or as the last reply left them), else its
   * workers from their records (./crew-records.ts: after a restart, say). Empty when the session is not this person's
   * (the caller already checked it exists).
   */
  async list(owner: SessionOwner, sessionId: string): Promise<SubagentList> {
    const entries = this.#entries.get(sessionId);
    if (entries === undefined || entries.length === 0) return crewRecordsOf(this.#services, owner, sessionId);
    if (entries.some((entry) => entry.owner.userId !== owner.userId))
      return { data: [], allowed: null, workerSpend: null };
    return this.#listOf(sessionId);
  }

  /** `actOnCodeSubagent`: the card as it now is, or null when no such subagent is in this session's crews. */
  act(
    owner: SessionOwner,
    sessionId: string,
    subagentId: string,
    op: 'pause' | 'resume' | 'stop',
  ): SubagentNode | null {
    if (subagentId === sessionId) return null;
    const entry = (this.#entries.get(sessionId) ?? []).findLast(
      (candidate) => (candidate.crew?.snapshot() ?? candidate.last)?.members.some((m) => m.id === subagentId) === true,
    );
    if (entry?.owner.userId !== owner.userId) return null;
    const crew = entry.crew;
    if (crew === null) {
      const ended = entry.last?.members.find((member) => member.id === subagentId);
      return ended === undefined ? null : subagentNodeOf(ended, entry.checks.get(ended.id) ?? null);
    }
    if (op === 'pause') crew.pause(subagentId);
    else if (op === 'resume') crew.resume(subagentId);
    else crew.stop(subagentId);
    const member = crew.snapshot().members.find((candidate) => candidate.id === subagentId);
    return member === undefined ? null : subagentNodeOf(member, entry.checks.get(member.id) ?? null);
  }
}

const registries = new WeakMap<AppServices, SessionCrews>();

export function crewsOf(services: AppServices): SessionCrews {
  let registry = registries.get(services);
  if (registry === undefined) {
    registry = new SessionCrews(services);
    registries.set(services, registry);
  }
  return registry;
}
