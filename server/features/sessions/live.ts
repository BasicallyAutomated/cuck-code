/**
 * (A "turn id" here is the run's key: the reply's client id, known before the runtime names the turn.)
 *
 * Turns that survive a refresh (A2.3; the `LlmChatTurnRegistry` pattern): a turn runs on the server, not in the
 * request that started it. Each event it emits gets the next OFFSET and is kept twice: in this process for the
 * live followers, and in `agent_turn_events` for a follower that comes back after this process is gone. A page that
 * refreshes re-attaches with the last offset it holds and gets every later event exactly once, then the live ones.
 *
 * Leaving does not stop a turn: only `cancel` (Stop) or a drain does. A person's answer to a card (a permission
 * request, an edit's hunks) resolves the waiter here.
 */
import type { Part, RuntimeEvent, TurnStatus } from '@cuckcode/agent-runtime';
import type { PermissionDecision } from '../../../packages/tool-host/src/protocol/index.ts';
import type { AppServices } from '../../core/module.ts';
import { AgentFileEvents } from '../code/agent-file-events.ts';
import { hintChatStrip } from './chat-strip-hints.ts';
import { asOwner, type SessionOwner } from './store.ts';

/** How long a Stop for a reply not registered yet is kept for it (the reply's start, from its request's arrival). */
export const STOP_AHEAD_MS = 2 * 60 * 1000;

/** Why a card expired: how its turn ended (the turn's own error when it has one). */
export function endedReason(status: string, error: string | null | undefined): string {
  return error !== null && error !== undefined && error !== ''
    ? error
    : `the turn ended (${status}) before it was answered`;
}

/** A pending permission card as it reads once its turn is over: status `expired`, no decision, the reason. */
export function expiredCard(part: unknown, reason: string): unknown {
  return { ...(part as object), status: 'expired', decision: null, endedReason: reason };
}

export interface TurnEvent {
  readonly offset: number;
  readonly event: RuntimeEvent;
}

interface LiveTurn {
  readonly turnId: string;
  readonly sessionId: string;
  readonly owner: SessionOwner;
  readonly events: TurnEvent[];
  readonly followers: Set<(event: TurnEvent | null) => void>;
  readonly controller: AbortController;
  /** Writes to agent_turn_events, in order (each waits for the one before). */
  saved: Promise<void>;
  ended: boolean;
  /** Its end was announced (`onTurnEnding`): once, before its `turn.ended` or at its end without one. */
  ending: boolean;
  /** The person's Stop was taken by the turn's own handler (its main reply stopped; background agents work on). */
  personStopped?: boolean;
  /** Announces what the turn's tools write to the project's open file tree (../code/agent-file-events.ts). */
  readonly files: AgentFileEvents;
  /** How many of the turn's steps its events have shown so far: what each card it shows next is stamped with. */
  steps: number;
  /** Tool calls that have started and not finished (their `running_tool` activity, until their step): by call id. */
  readonly inFlight: Map<string, { readonly at: number; readonly timeoutMs: number | null }>;
}

/**
 * One event of a turn as it is kept: a card stamped with how many of the turn's steps came before it (where a saved
 * reply puts it: ./cards.ts, ./view.ts › partsOf), and the steps shown so far after it (one past the newest step's
 * index: a step carries its place in the turn). A card sent again (decided) keeps the place it was first shown at.
 */
export function stampedEvent(
  steps: number,
  event: RuntimeEvent,
): { readonly steps: number; readonly event: RuntimeEvent } {
  if (event.type === 'step') return { steps: Math.max(steps, event.step.index + 1), event };
  if (event.type === 'part' && event.afterStep === undefined) return { steps, event: { ...event, afterStep: steps } };
  return { steps, event };
}

export interface Waiter {
  readonly sessionId: string;
  /** The reply it belongs to: its answered card goes out on that reply's stream (and into its saved events). */
  readonly runKey: string;
  /** The card as it was shown (returned, answered, to the person who answered it). */
  readonly part: unknown;
  readonly resolve: (decision: PermissionDecision) => void;
}

/** A client-hosted session's tool call waiting for the client's result (./client-host.ts). */
export interface ToolWaiter {
  readonly sessionId: string;
  readonly resolve: (result: unknown) => void;
}

/** An edit waiting for its hunks to be decided (./review.ts): resolved with the accepted hunk indexes. */
export interface EditWaiter {
  readonly sessionId: string;
  /** The reply it belongs to: a hunk decided on its own goes out on that reply's stream. */
  readonly runKey: string;
  /** What ./edits.ts keeps of it: the edit's card and its hunks' cards as they stand. */
  readonly review: unknown;
  /** Each hunk's review card id, in the order of the edit's hunks (`reviewCodeHunk` names one). */
  readonly hunkIds: readonly string[];
  readonly resolve: (accepted: ReadonlySet<number>) => void;
}

export class LiveTurns {
  readonly #turns = new Map<string, LiveTurn>();
  readonly #waiters = new Map<string, Waiter>();
  readonly #edits = new Map<string, EditWaiter>();
  /** Sessions whose engine runs background agents now (`setBackground`), since when. */
  readonly #background = new Map<string, number>();
  readonly #tools = new Map<string, ToolWaiter>();
  /** By turn: what the person's Stop does first (`onPersonStop`): true when that was all it did. */
  readonly #personStops = new Map<string, () => boolean>();
  /** Replies being started (`claimStart`), until they open or the start gives up: a second start of one waits. */
  readonly #starts = new Map<string, { readonly opened: Promise<void>; readonly resolve: () => void }>();
  /**
   * The person's Stop for a reply not registered here yet (being started, or its request not arrived: the page names
   * the reply before the server does), by turn, with when it was pressed: applied the moment the reply opens, so a Stop
   * pressed while it starts is never dropped (2026-12-08, the owner: Stop did nothing during "Starting Claude Code…").
   */
  readonly #stopsAhead = new Map<string, number>();
  readonly #services: AppServices;
  /** The write behind each event, injectable for the verifier (a store that drops events, say). */
  readonly #persist: (owner: SessionOwner, sessionId: string, turnId: string, event: TurnEvent) => Promise<void>;

  constructor(
    services: AppServices,
    persist?: (owner: SessionOwner, sessionId: string, turnId: string, event: TurnEvent) => Promise<void>,
  ) {
    this.#services = services;
    this.#persist = persist ?? saveTurnEvent(services);
  }

  /** Registers a turn before it starts; its events then go through `emit`. */
  open(turnId: string, sessionId: string, owner: SessionOwner): AbortController {
    const controller = new AbortController();
    this.#turns.set(turnId, {
      turnId,
      sessionId,
      owner,
      events: [],
      followers: new Set(),
      controller,
      saved: Promise.resolve(),
      ended: false,
      ending: false,
      files: new AgentFileEvents(this.#services, owner, sessionId),
      steps: 0,
      inFlight: new Map(),
    });
    announceOpened(this.#services, turnId, sessionId);
    this.releaseStart(turnId);
    this.#applyStopAhead(turnId, controller);
    return controller;
  }

  /** A Stop pressed for `turnId` before it opened: its signal aborts now, and it ends at once as `stopped`. */
  #applyStopAhead(turnId: string, controller: AbortController): void {
    const at = this.#stopsAhead.get(turnId);
    if (at === undefined) return;
    this.#stopsAhead.delete(turnId);
    if (this.#services.now().getTime() - at <= STOP_AHEAD_MS) controller.abort(new Error('stopped by the person'));
  }

  /**
   * Claims the start of the reply `turnId` (synchronously, so two requests that both found it not started cannot
   * both start it: a steer's next reply is started by the server and may be asked for by the page too). False: it is
   * being started, or runs, already; `whenStarted` then waits for it.
   */
  claimStart(turnId: string): boolean {
    if (this.#starts.has(turnId) || this.#turns.has(turnId)) return false;
    let resolve = (): void => undefined;
    const opened = new Promise<void>((done) => {
      resolve = done;
    });
    this.#starts.set(turnId, { opened, resolve });
    return true;
  }

  /** Resolves once the reply being started under `turnId` opened (or its start gave up); at once when none is. */
  whenStarted(turnId: string): Promise<void> {
    return this.#starts.get(turnId)?.opened ?? Promise.resolve();
  }

  /** The claim on `turnId`'s start is over (it opened, or the start failed). */
  releaseStart(turnId: string): void {
    const start = this.#starts.get(turnId);
    if (start === undefined) return;
    this.#starts.delete(turnId);
    start.resolve();
  }

  /**
   * Registers a turn that ran before this process (local mode's engine resuming it, A2.2): the events it saved are
   * loaded first, so a follower replays them and the turn's next event takes the next offset after them (none is
   * written twice, none is skipped).
   */
  async reopen(turnId: string, sessionId: string, owner: SessionOwner): Promise<AbortController> {
    const rows = await asOwner(this.#services, owner, (db) =>
      db
        .selectFrom('agent_turn_events')
        .select(['seq', 'event'])
        .where('run_key', '=', turnId)
        .orderBy('seq')
        .execute(),
    );
    const controller = new AbortController();
    const events: TurnEvent[] = [];
    // Offsets are dense from 1: a gap (an event a crash cut off before it was saved) ends the loaded run of them.
    for (const row of rows) {
      if (row.seq !== events.length + 1) break;
      events.push({ offset: row.seq, event: JSON.parse(row.event) as RuntimeEvent });
    }
    this.#turns.set(turnId, {
      turnId,
      sessionId,
      owner,
      events,
      followers: new Set(),
      controller,
      saved: Promise.resolve(),
      ended: false,
      ending: false,
      files: new AgentFileEvents(this.#services, owner, sessionId),
      steps: events.reduce((steps, entry) => stampedEvent(steps, entry.event).steps, 0),
      inFlight: new Map(),
    });
    announceOpened(this.#services, turnId, sessionId);
    this.releaseStart(turnId);
    this.#applyStopAhead(turnId, controller);
    return controller;
  }

  /** Records one event of a turn: the next offset, kept here and on disk, sent to every follower. */
  emit(turnId: string, event: RuntimeEvent): void {
    const live = this.#turns.get(turnId);
    if (live === undefined || live.ended) return;
    // The turn's end settles every card still waiting on the person, before the end itself (./settle-cards.ts), and
    // says what became of the messages sent while it ran (./steers.ts), so the reply's last parts carry it.
    if (event.type === 'turn.ended') {
      this.settle(turnId, endedReason(event.turn.status, event.turn.error));
      this.#announceEnding(live, event.turn.status);
    }
    // A card is kept with where it was shown, so the saved reply draws it there too (`stampedEvent`).
    const stamped = stampedEvent(live.steps, event);
    live.steps = stamped.steps;
    if (event.type === 'turn.ended') live.inFlight.clear();
    else if (event.type === 'activity' && event.activity?.kind === 'running_tool')
      live.inFlight.set(event.activity.callId, { at: event.activity.at, timeoutMs: event.activity.timeoutMs });
    else if (event.type === 'step' && event.step.kind === 'tool') live.inFlight.delete(event.step.call.id);
    const entry: TurnEvent = { offset: live.events.length + 1, event: stamped.event };
    live.events.push(entry);
    live.saved = live.saved
      .then(() => this.#persist(live.owner, live.sessionId, turnId, entry))
      .catch((error: unknown) => {
        this.#services.log.warn({ err: error, turnId }, 'sessions: a turn event was not saved');
      });
    for (const follower of live.followers) follower(entry);
    live.files.observe(event);
    if (event.type === 'turn.ended') this.end(turnId);
  }

  /**
   * Every permission card of `turnId` still waiting on the person goes out as `expired` with `reason` (and its waiter
   * is dropped, so a late answer finds none), on the turn's own stream and into its saved events.
   */
  settle(turnId: string, reason: string): void {
    for (const [requestId, waiter] of [...this.#waiters]) {
      if (waiter.runKey !== turnId) continue;
      this.#waiters.delete(requestId);
      waiter.resolve('deny');
      this.emit(turnId, { type: 'part', turnId, part: expiredCard(waiter.part, reason) as Part });
    }
  }

  /** The turn ended (or paused): followers are told, its saves finish, it leaves the registry once they have. */
  end(turnId: string): void {
    const live = this.#turns.get(turnId);
    if (live === undefined || live.ended) return;
    this.settle(turnId, endedReason('interrupted', null));
    // An end with no `turn.ended` (a drain, a turn that failed to run): stopped when the person stopped it.
    this.#announceEnding(live, live.controller.signal.aborted ? 'stopped' : null);
    live.ended = true;
    this.#personStops.delete(turnId);
    live.files.stop();
    for (const follower of live.followers) follower(null);
    live.followers.clear();
    void live.saved.then(() => {
      if (this.#turns.get(turnId) === live) this.#turns.delete(turnId);
    });
  }

  /**
   * The reply's own work is over (its path's last step: after its turn ended and what it held was closed): it ends if
   * it had not, and what waited for it to end runs now (`onTurnReleased`: settings changed mid-turn, then the reply a
   * late message starts, ./mid-turn.ts).
   */
  release(turnId: string, sessionId: string): void {
    this.end(turnId);
    for (const listener of releasedListeners.get(this.#services) ?? []) {
      try {
        listener(turnId, sessionId);
      } catch (error) {
        this.#services.log.warn({ err: error, turnId }, 'sessions: a turn-end watcher failed');
      }
    }
  }

  #announceEnding(live: LiveTurn, status: TurnStatus | null): void {
    if (live.ending) return;
    live.ending = true;
    for (const listener of endingListeners.get(this.#services) ?? []) {
      try {
        listener(live.turnId, live.sessionId, status);
      } catch (error) {
        this.#services.log.warn({ err: error, turnId: live.turnId }, 'sessions: a turn-end watcher failed');
      }
    }
  }

  /** Stop: the turn's signal aborts; it ends at its next boundary as `stopped`. */
  cancel(turnId: string): boolean {
    const live = this.#turns.get(turnId);
    if (live === undefined) return false;
    this.#personStops.delete(turnId);
    live.controller.abort(new Error('stopped by the person'));
    return true;
  }

  /**
   * The person's Stop button (`cancelCodeMessage`): what the turn registered for it (`onPersonStop`) goes first, and
   * when that was all it had to do (a Claude Code turn whose background agents work: ../engines/run.ts › personStop),
   * the turn goes on; otherwise it is cancelled. Any other stop (the supervisor, a tripwire) is `cancel`. A reply not
   * registered yet (still being started) is stopped the moment it opens (`#stopsAhead`).
   */
  stopByPerson(turnId: string): boolean {
    const first = this.#personStops.get(turnId);
    const live = this.#turns.get(turnId);
    if (live === undefined) {
      const now = this.#services.now().getTime();
      for (const [id, at] of this.#stopsAhead) if (now - at > STOP_AHEAD_MS) this.#stopsAhead.delete(id);
      this.#stopsAhead.set(turnId, now);
      return true;
    }
    if (first !== undefined && !live.ended) {
      let handled = false;
      try {
        handled = first();
      } catch (error) {
        this.#services.log.warn({ err: error, turnId }, 'sessions: a turn’s own stop failed');
      }
      if (handled) {
        live.personStopped = true;
        return true;
      }
    }
    return this.cancel(turnId);
  }

  /**
   * Whether `turnId` is on its way out: the person stopped it (or its main reply, its background agents working on),
   * it was cancelled, or its end was announced. A new message for its session then ends it and goes after it
   * (`endBefore`), never refused (2026-12-13: a follow-up sent right after Stop met and was lost).
   */
  stopping(turnId: string): boolean {
    const live = this.#turns.get(turnId);
    if (live === undefined || live.ended) return true;
    return live.controller.signal.aborted || live.personStopped === true || live.ending;
  }

  /**
   * Ends `turnId` (a stop of everything it still runs, its background agents too: they stay resumable,
   * ./claude-agents.ts) and waits, at most `ms`, until it has ended. True: it has.
   */
  async endBefore(turnId: string, ms: number): Promise<boolean> {
    const live = this.#turns.get(turnId);
    if (live === undefined || live.ended) return true;
    const ended = new Promise<void>((resolve) => {
      const follower = (event: TurnEvent | null): void => {
        if (event !== null) return;
        live.followers.delete(follower);
        resolve();
      };
      live.followers.add(follower);
    });
    if (!live.controller.signal.aborted) this.cancel(turnId);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, ms);
    });
    await Promise.race([ended, late]);
    clearTimeout(timer);
    return live.ended;
  }

  /** What the person's Stop does first for `turnId` (true: that was all); answers the function that removes it. */
  onPersonStop(turnId: string, first: () => boolean): () => void {
    this.#personStops.set(turnId, first);
    return () => {
      if (this.#personStops.get(turnId) === first) this.#personStops.delete(turnId);
    };
  }

  running(sessionId: string): string | null {
    for (const live of this.#turns.values()) if (live.sessionId === sessionId && !live.ended) return live.turnId;
    return null;
  }

  /** The sessions answering a reply now (each has a turn here that has not ended): the queue's turns wait for them. */
  answering(): ReadonlySet<string> {
    const sessions = new Set<string>();
    for (const live of this.#turns.values()) if (!live.ended) sessions.add(live.sessionId);
    return sessions;
  }

  /** Saves done so far (a test waits on it before reading the table). */
  async settled(turnId: string): Promise<void> {
    await this.#turns.get(turnId)?.saved;
  }

  /**
   * Every event after `after`, then the live ones until the turn ends. From this process's memory when the turn is
   * here, else from `agent_turn_events` (the turn ran in another process, or ended). Each offset once, in order.
   */
  async *follow(owner: SessionOwner, turnId: string, after: number, signal: AbortSignal): AsyncGenerator<TurnEvent> {
    const live = this.#turns.get(turnId);
    if (live === undefined) {
      const rows = await asOwner(this.#services, owner, (db) =>
        db
          .selectFrom('agent_turn_events')
          .select(['seq', 'event'])
          .where('run_key', '=', turnId)
          .where('seq', '>', after)
          .orderBy('seq')
          .execute(),
      );
      for (const row of rows) {
        yield {
          offset: row.seq,
          event: JSON.parse(row.event) as RuntimeEvent,
        };
      }
      return;
    }
    // Subscribe first, then replay what is already here: an event emitted in between is queued, not lost.
    const queue: (TurnEvent | null)[] = [];
    let wake: (() => void) | null = null;
    const push = (event: TurnEvent | null): void => {
      queue.push(event);
      wake?.();
    };
    live.followers.add(push);
    const stop = (): void => {
      push(null);
    };
    signal.addEventListener('abort', stop, { once: true });
    try {
      let last = after;
      for (const entry of live.events.slice()) {
        if (entry.offset > last) {
          last = entry.offset;
          yield entry;
        }
      }
      if (live.ended) return;
      for (;;) {
        while (queue.length === 0) await new Promise<void>((resolve) => (wake = resolve));
        wake = null;
        const next = queue.shift() ?? null;
        if (next === null) return;
        if (next.offset > last) {
          last = next.offset;
          yield next;
        }
      }
    } finally {
      live.followers.delete(push);
      signal.removeEventListener('abort', stop);
    }
  }

  /**
   * The events a run has recorded so far, without waiting for more: what a page that opens mid-turn draws (the
   * reply's parts so far, the card that waits on the person). From memory when the run is here, else the table.
   */
  /** The events of a run still here (none: it is not, or it ended), as they are now. */
  eventsOf(turnId: string): readonly TurnEvent[] {
    return this.#turns.get(turnId)?.events.slice() ?? [];
  }

  async snapshot(owner: SessionOwner, turnId: string): Promise<readonly TurnEvent[]> {
    const live = this.#turns.get(turnId);
    if (live !== undefined) return live.events.slice();
    const rows = await asOwner(this.#services, owner, (db) =>
      db
        .selectFrom('agent_turn_events')
        .select(['seq', 'event'])
        .where('run_key', '=', turnId)
        .orderBy('seq')
        .execute(),
    );
    return rows.map((row) => ({ offset: row.seq, event: JSON.parse(row.event) as RuntimeEvent }));
  }

  /** Whether a run already recorded events (it ran before, here or in another process): then it is replayed. */
  async hasEvents(owner: SessionOwner, turnId: string): Promise<boolean> {
    if (this.#turns.has(turnId)) return true;
    const row = await asOwner(this.#services, owner, (db) =>
      db.selectFrom('agent_turn_events').select('seq').where('run_key', '=', turnId).limit(1).executeTakeFirst(),
    );
    return row !== undefined;
  }

  /** A card waits on the person; `answer` resolves it. */
  wait(requestId: string, waiter: Waiter): void {
    this.#waiters.set(requestId, waiter);
    this.#waitingChanged(waiter.sessionId);
  }

  /** The session started or stopped waiting on its person: their chat strip says so (./chat-strip-hints.ts). */
  #waitingChanged(sessionId: string): void {
    for (const live of this.#turns.values()) {
      if (live.sessionId !== sessionId) continue;
      hintChatStrip(this.#services, live.owner.userId);
      return;
    }
  }

  /** The edit waiting under `editId` in this session, or null. */
  pendingEdit(sessionId: string, editId: string): EditWaiter | null {
    const waiter = this.#edits.get(editId);
    return waiter?.sessionId === sessionId ? waiter : null;
  }

  waitEdit(editId: string, waiter: EditWaiter): void {
    this.#edits.set(editId, waiter);
    this.#waitingChanged(waiter.sessionId);
  }

  /** The pending edit in this session one of whose hunk cards is `hunkId`, and where that hunk is in it; else null. */
  editOfHunk(
    sessionId: string,
    hunkId: string,
  ): { readonly editId: string; readonly position: number; readonly waiter: EditWaiter } | null {
    for (const [editId, waiter] of this.#edits) {
      const position = waiter.sessionId === sessionId ? waiter.hunkIds.indexOf(hunkId) : -1;
      if (position >= 0) return { editId, position, waiter };
    }
    return null;
  }

  /** The person decided an edit's hunks; null when no such edit waits in this session. */
  decideEdit(sessionId: string, editId: string, accepted: ReadonlySet<number>): EditWaiter | null {
    const waiter = this.#edits.get(editId);
    if (waiter?.sessionId !== sessionId) return null;
    this.#edits.delete(editId);
    waiter.resolve(accepted);
    this.#waitingChanged(sessionId);
    return waiter;
  }

  /** A client-hosted call waits for its result; `submitTool` resolves it, `dropTool` forgets it (the turn stopped). */
  waitTool(callId: string, waiter: ToolWaiter): void {
    this.#tools.set(callId, waiter);
  }

  dropTool(callId: string): void {
    this.#tools.delete(callId);
  }

  /** The client's result for `callId`; false when no such call waits in this session (unknown, answered, another's). */
  submitTool(sessionId: string, callId: string, result: unknown): boolean {
    const waiter = this.#tools.get(callId);
    if (waiter?.sessionId !== sessionId) return false;
    this.#tools.delete(callId);
    waiter.resolve(result);
    return true;
  }

  /**
   * Whether something of this session waits on the person now: a card to answer (a permission, a question) or an
   * edit's hunks to decide. A session that waits is said `waiting`, not `running` (./view.ts › codeSessionOf).
   */
  /**
   * The engine says its own background agents of this session's turn are running (an answer carried `more`), or that
   * none are; since when, for the supervisor (2026-11-28: it called a turn whose Ultracode workflow had worked for 20
   * minutes in silence stalled, and stopped it, workflow and all).
   */
  setBackground(sessionId: string, running: boolean, at: number): void {
    if (!running) this.#background.delete(sessionId);
    else if (!this.#background.has(sessionId)) this.#background.set(sessionId, at);
  }

  /** Since when background agents of this session's turn run; null: none. */
  backgroundSince(sessionId: string): number | null {
    return this.#background.get(sessionId) ?? null;
  }

  /**
   * The longest-running tool call of this session's live turn that has started and not finished: since when, and how
   * long it said it may run (null: it named no limit). For the supervisor's stall check, which a call that writes no
   * event must not trip. Null: none runs.
   */
  toolInFlight(sessionId: string): { readonly since: number; readonly timeoutMs: number | null } | null {
    let found: { readonly since: number; readonly timeoutMs: number | null } | null = null;
    for (const live of this.#turns.values()) {
      if (live.sessionId !== sessionId || live.ended) continue;
      for (const call of live.inFlight.values())
        if (found === null || call.at < found.since) found = { since: call.at, timeoutMs: call.timeoutMs };
    }
    return found;
  }

  waitsOnPerson(sessionId: string): boolean {
    for (const waiter of this.#waiters.values()) if (waiter.sessionId === sessionId) return true;
    for (const waiter of this.#edits.values()) if (waiter.sessionId === sessionId) return true;
    return false;
  }

  answer(sessionId: string, requestId: string, decision: PermissionDecision): Waiter | null {
    const waiter = this.#waiters.get(requestId);
    if (waiter?.sessionId !== sessionId) return null;
    this.#waiters.delete(requestId);
    waiter.resolve(decision);
    this.#waitingChanged(sessionId);
    return waiter;
  }
}

/** The real save of one turn event (the default of `LiveTurns`; exported so a test can wrap it). */
export function saveTurnEvent(
  services: AppServices,
): (owner: SessionOwner, sessionId: string, turnId: string, event: TurnEvent) => Promise<void> {
  return (owner, sessionId, turnId, event) =>
    asOwner(services, owner, async (db) => {
      await db
        .insertInto('agent_turn_events')
        .values({
          run_key: turnId,
          session_id: sessionId,
          seq: event.offset,
          user_id: owner.userId,
          event: JSON.stringify(event.event),
          created_at: services.now(),
        })
        .onConflict((conflict) => conflict.columns(['run_key', 'seq']).doNothing())
        .execute();
    });
}

/** Called with each turn opened in this process (its run key and session), whoever started it. */
export type TurnOpenedListener = (turnId: string, sessionId: string) => void;

/** Per app, not per registry: a test that swaps the registry (`setLiveTurns`) keeps its watchers. */
const openedListeners = new WeakMap<AppServices, Set<TurnOpenedListener>>();

/**
 * Watches the turns this process opens (`LiveTurns.open` / `reopen`: the person's turns on this computer, the hub's
 * through the link, a resumed one): what wakes the app link's session relay at once instead of it polling the API
 * (server/features/app-link/events.ts). Answers the function that stops watching. A listener runs inside `open`, so
 * it must be quick and never throw (one that does is logged and skipped; the turn starts regardless).
 */
export function onTurnOpened(services: AppServices, listener: TurnOpenedListener): () => void {
  let listeners = openedListeners.get(services);
  if (listeners === undefined) {
    listeners = new Set();
    openedListeners.set(services, listeners);
  }
  listeners.add(listener);
  const held = listeners;
  return () => {
    held.delete(listener);
  };
}

/**
 * Called once per turn as it ends: before its `turn.ended` is recorded (its status), or at an end with none (`null`,
 * or `stopped` when the person stopped it). Synchronous, inside the registry: it may emit the turn's last parts.
 */
export type TurnEndingListener = (turnId: string, sessionId: string, status: TurnStatus | null) => void;

/** Called when a reply's path has finished with it (`LiveTurns.release`): after its turn ended and its host closed. */
export type TurnReleasedListener = (turnId: string, sessionId: string) => void;

const endingListeners = new WeakMap<AppServices, Set<TurnEndingListener>>();
const releasedListeners = new WeakMap<AppServices, Set<TurnReleasedListener>>();

function listen<T>(map: WeakMap<AppServices, Set<T>>, services: AppServices, listener: T): () => void {
  let listeners = map.get(services);
  if (listeners === undefined) {
    listeners = new Set();
    map.set(services, listeners);
  }
  listeners.add(listener);
  const held = listeners;
  return () => {
    held.delete(listener);
  };
}

/** Watches each turn's end, as it ends (./steers.ts: what became of the messages sent while it ran). */
export const onTurnEnding = (services: AppServices, listener: TurnEndingListener): (() => void) =>
  listen(endingListeners, services, listener);

/** Watches each reply's release (./mid-turn.ts: what waited for the turn to end runs then). */
export const onTurnReleased = (services: AppServices, listener: TurnReleasedListener): (() => void) =>
  listen(releasedListeners, services, listener);

function announceOpened(services: AppServices, turnId: string, sessionId: string): void {
  for (const listener of openedListeners.get(services) ?? []) {
    try {
      listener(turnId, sessionId);
    } catch (error) {
      services.log.warn({ err: error, turnId }, 'sessions: a turn watcher failed');
    }
  }
}

const registries = new WeakMap<AppServices, LiveTurns>();

/** Tests: this app's registry is `live` (a mutant that drops what it saves, say). */
export function setLiveTurns(services: AppServices, live: LiveTurns): void {
  registries.set(services, live);
}

export function liveTurnsOf(services: AppServices): LiveTurns {
  let registry = registries.get(services);
  if (registry === undefined) {
    registry = new LiveTurns(services);
    registries.set(services, registry);
  }
  return registry;
}
