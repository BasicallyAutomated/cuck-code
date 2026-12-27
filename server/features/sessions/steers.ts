/**
 * Steering (2026-11-29): the messages a person sends while a
 * session's reply runs (`steerCodeMessage`), held per session in this process until the running turn takes them.
 *
 *  - This app's agent PULLS them: before each model call the loop asks (`take`, the runtime's `steers` option), and
 *    what it takes lands there, after the round's results (packages/agent-runtime/src/loop/steer.ts).
 *  - Claude Code is PUSHED them: a running turn `attach`es a target that writes each to `claude`'s stdin at once, as
 *    its own terminal does with typed input; Claude Code takes it at its next tool boundary (or, sent during its last
 *    answer, as a turn of its own after it) and echoes it there (`--replay-user-messages`), which is `landed`.
 *  - Either way a landed message becomes a `steer` part of the reply, `delivered`, where it landed (`afterStep`), and
 *    it answers the reply's open question cards (each goes out again `answered`: ./question-parts.ts). It is kept in
 *    the turn's record too (`Turn.steers`): this app's agent's loop adds it; a relayed turn (Claude Code, Codex) keeps
 *    it with `landedSteersOf`, saved as it lands, so it counts as the person's words at once (declare_test_update,
 *    ../test-guard/person-words.ts; 2026-12-15: only the words that started a turn counted there).
 *  - At the turn's end (`ending`, before its `turn.ended`): what never landed is `carried` (it starts the next reply,
 *    `nextReplyId`, through ./mid-turn.ts), or `returned` when the person stopped the reply (back to the composer).
 *    A turn with no way to take them mid-turn (a paired peer's engine) carries them all: nothing is lost.
 *
 * Kept in memory, like the running turns themselves (./live.ts): a restart loses what was still queued.
 */
import type { Part, Turn, TurnStatus, TurnSteer } from '@cuckcode/agent-runtime';
import type { CodeSession, SteerPart } from '../../../src/api/contract/index.ts';
import type { Principal } from '../../core/auth/principal.ts';
import type { AppServices } from '../../core/module.ts';
import { iso } from './view.ts';
import { liveTurnsOf, onTurnEnding } from './live.ts';
import { answeredByMessage, openQuestionsIn } from './question-parts.ts';

export interface QueuedSteer {
  readonly id: string;
  readonly text: string;
  /** The reply it starts when it misses the running one. */
  readonly replyId: string;
  /** Who sent it: the next reply it starts is theirs. */
  readonly principal: Principal;
  readonly sentAt: number;
  /** The reply it was sent to (its run key). */
  readonly runKey: string;
  /** Handed to the running engine (written to Claude Code's stdin), waiting for its echo. */
  sent: boolean;
}

/** A running turn that takes messages the moment they come (Claude Code): false when it no longer takes any. */
export type SteerTarget = (text: string) => Promise<boolean>;

/** The reply that starts from messages the last one missed. */
export interface CarriedReply {
  readonly sessionId: string;
  readonly replyId: string;
  /** Their words, in order, as the next reply's input. */
  readonly input: string;
  readonly principal: Principal;
}

export class Steers {
  readonly #services: AppServices;
  /** By session: what waits for (or was handed to) its running turn, oldest first. */
  readonly #queues = new Map<string, QueuedSteer[]>();
  /** By run key: the running turn that takes messages as they come. */
  readonly #targets = new Map<string, SteerTarget>();
  /** By the reply it starts: a reply that late messages start (read by whoever starts it). */
  readonly #carried = new Map<string, CarriedReply>();

  constructor(services: AppServices) {
    this.#services = services;
    onTurnEnding(services, (runKey, sessionId, status) => {
      this.#ending(runKey, sessionId, status);
    });
  }

  /** Queues `steer` for the running reply `runKey` of `sessionId`; the same id twice is the same message. */
  add(sessionId: string, steer: Omit<QueuedSteer, 'sent'>): void {
    const queue = this.#queues.get(sessionId) ?? [];
    if (queue.some((queued) => queued.id === steer.id)) return;
    const entry: QueuedSteer = { ...steer, sent: false };
    queue.push(entry);
    this.#queues.set(sessionId, queue);
    const target = this.#targets.get(steer.runKey);
    if (target !== undefined) void this.#push(target, entry);
  }

  /** What waits for `sessionId`'s running turn (the queued and the handed-over), oldest first. */
  pending(sessionId: string): readonly QueuedSteer[] {
    return this.#queues.get(sessionId) ?? [];
  }

  /**
   * A running turn that takes messages as they come (Claude Code): what is queued for it goes now, and each later one
   * as it arrives. Answers the function that detaches it.
   */
  attach(runKey: string, sessionId: string, target: SteerTarget): () => void {
    this.#targets.set(runKey, target);
    for (const entry of this.#queues.get(sessionId) ?? [])
      if (!entry.sent && entry.runKey === runKey) void this.#push(target, entry);
    return () => {
      if (this.#targets.get(runKey) === target) this.#targets.delete(runKey);
    };
  }

  async #push(target: SteerTarget, entry: QueuedSteer): Promise<void> {
    entry.sent = true;
    const taken = await target(entry.text).catch(() => false);
    // Not taken (the turn already ended its run): it stays queued, and the turn's end carries it.
    if (!taken) entry.sent = false;
  }

  /**
   * This app's agent, before a model call: every message queued for the running reply, taken (they land now, after
   * `atStep` steps), each as a `delivered` part of the reply. Empty: none waits.
   */
  take(sessionId: string, atStep: number): readonly QueuedSteer[] {
    const queue = this.#queues.get(sessionId) ?? [];
    const runKey = liveTurnsOf(this.#services).running(sessionId);
    const taken = queue.filter((entry) => !entry.sent && entry.runKey === runKey);
    if (taken.length === 0) return [];
    this.#keep(
      sessionId,
      queue.filter((entry) => !taken.includes(entry)),
    );
    for (const entry of taken) this.#emit(entry, { status: 'delivered', afterStep: atStep, nextReplyId: null });
    return taken;
  }

  /**
   * Claude Code echoed the oldest message handed to `runKey`: it landed after `atStep` of the reply's steps. Answers
   * it as the turn keeps it (null: none was waiting for its echo).
   */
  landed(runKey: string, sessionId: string, atStep: number): TurnSteer | null {
    const queue = this.#queues.get(sessionId) ?? [];
    const entry = queue.find((candidate) => candidate.sent && candidate.runKey === runKey);
    if (entry === undefined) return null;
    this.#keep(
      sessionId,
      queue.filter((candidate) => candidate !== entry),
    );
    this.#emit(entry, { status: 'delivered', afterStep: atStep, nextReplyId: null });
    return { id: entry.id, text: entry.text, afterStep: atStep };
  }

  /** Whether `runKey` still waits for a message it was handed to land (Claude Code: hold the turn for its echo). */
  waiting(runKey: string, sessionId: string): boolean {
    return (this.#queues.get(sessionId) ?? []).some((entry) => entry.sent && entry.runKey === runKey);
  }

  /** The reply late messages start under `replyId` (whoever starts it reads its words); null when it is none. */
  carried(replyId: string): CarriedReply | null {
    return this.#carried.get(replyId) ?? null;
  }

  /** That reply started: it is no longer waiting to be. */
  dropCarried(replyId: string): void {
    this.#carried.delete(replyId);
  }

  /** The replies late messages start in `sessionId`, oldest first (./mid-turn.ts starts them). */
  carriedIn(sessionId: string): readonly CarriedReply[] {
    return [...this.#carried.values()].filter((carried) => carried.sessionId === sessionId);
  }

  /** At a turn's end: what never landed is carried to the next reply, or returned when the person stopped it. */
  #ending(runKey: string, sessionId: string, status: TurnStatus | null): void {
    this.#targets.delete(runKey);
    const queue = this.#queues.get(sessionId) ?? [];
    const missed = queue.filter((entry) => entry.runKey === runKey);
    if (missed.length === 0) return;
    this.#keep(
      sessionId,
      queue.filter((entry) => entry.runKey !== runKey),
    );
    if (status === 'stopped') {
      for (const entry of missed) this.#emit(entry, { status: 'returned', afterStep: null, nextReplyId: null });
      return;
    }
    const first = missed[0];
    if (first === undefined) return;
    this.#carried.set(first.replyId, {
      sessionId,
      replyId: first.replyId,
      input: missed.map((entry) => entry.text).join('\n\n'),
      principal: first.principal,
    });
    for (const entry of missed) this.#emit(entry, { status: 'carried', afterStep: null, nextReplyId: first.replyId });
  }

  #keep(sessionId: string, queue: QueuedSteer[]): void {
    if (queue.length === 0) this.#queues.delete(sessionId);
    else this.#queues.set(sessionId, queue);
  }

  #emit(entry: QueuedSteer, where: Pick<SteerPart, 'status' | 'afterStep' | 'nextReplyId'>): void {
    const part: SteerPart = { type: 'steer', id: entry.id, text: entry.text, sentAt: iso(entry.sentAt), ...where };
    const live = liveTurnsOf(this.#services);
    live.emit(entry.runKey, { type: 'part', turnId: entry.runKey, part: part as unknown as Part });
    if (where.status === 'returned') return;
    // The person's message answers the reply's open question cards (a card's answer IS a message, sent as a steer while
    // the reply runs: one long Claude Code reply, 2026-12-04). Each goes out again `answered`, into the reply's saved
    // events too, so it never re-arms on a reload or a replay, and a later card is offered on its own.
    const open = openQuestionsIn(live.eventsOf(entry.runKey).map((saved) => saved.event));
    for (const card of answeredByMessage(open, entry.text))
      live.emit(entry.runKey, { type: 'part', turnId: entry.runKey, part: card as unknown as Part });
  }
}

/** A session's own read: the messages still waiting to land in its running reply (nothing: absent). */
export function pendingSteersOf(services: AppServices, sessionId: string): Pick<CodeSession, 'pendingSteers'> {
  const waiting = steersOf(services).pending(sessionId);
  if (waiting.length === 0) return {};
  return {
    pendingSteers: waiting.map((entry) => ({
      id: entry.id,
      text: entry.text,
      replyId: entry.replyId,
      sentAt: iso(entry.sentAt),
    })),
  };
}

/** A relayed turn's record of the person's messages that landed in it (see `landedSteersOf`). */
export interface LandedSteers {
  /** One landed (`Steers.landed`'s answer; null: none): kept, and the running turn saved with it. */
  land(steer: TurnSteer | null): void;
  /** The turn ends: no more saves of the running turn; answers what its ended record carries (none landed: nothing). */
  close(): Promise<Pick<Turn, 'steers'>>;
}

/**
 * The person's messages that landed in a relayed turn (Claude Code, Codex), kept as this app's agent keeps them
 * (`Turn.steers`): the running turn `base` is saved again with them as each lands, one save after another, so they
 * are the person's words in the record while the turn still runs. A failed save is `warn`ed; the ended turn's own save
 * (with `close`'s answer) keeps them all the same.
 */
export function landedSteersOf(
  base: Turn,
  save: (turn: Turn) => Promise<void>,
  warn: (error: unknown) => void,
): LandedSteers {
  const landed: TurnSteer[] = [];
  let saving = Promise.resolve();
  let open = true;
  return {
    land(steer) {
      if (steer === null) return;
      landed.push(steer);
      if (!open) return;
      const turn: Turn = { ...base, steers: [...landed] };
      saving = saving.then(() => save(turn)).catch(warn);
    },
    async close() {
      open = false;
      await saving;
      return landed.length === 0 ? {} : { steers: [...landed] };
    },
  };
}

const registries = new WeakMap<AppServices, Steers>();

export function steersOf(services: AppServices): Steers {
  let registry = registries.get(services);
  if (registry === undefined) {
    registry = new Steers(services);
    registries.set(services, registry);
  }
  return registry;
}
