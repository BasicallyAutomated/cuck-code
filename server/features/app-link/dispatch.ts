/**
 * The hub's requests, dispatched (hub API 2.1, P.4): answered CONCURRENTLY, at most APP_LINK_MAX_IN_FLIGHT at a time,
 * so a slow call (a long file write, a test run's wait, a turn's start) never stalls the link: a quick list asked
 * after it answers first. Past the bound a request waits its turn in arrival order.
 *
 * Order is kept only where the contract needs it, by a key per thing a request acts on:
 *  - `events.subscribe` / `events.unsubscribe` of one subscription (an unsubscribe never overtakes its subscribe);
 *  - `sessions.steer` / `sessions.stop` of one session (a stop after a steer sees the turn the steer started);
 *  - `projects.linkJob` / `projects.unlinkJob` of one project (the last word wins, as the hub sent it);
 *  - `testRun.gameServer.*` of one run (a close never overtakes its open);
 *  - `terminals.input` / `terminals.resize` of one terminal (2.2: keystrokes stay in order).
 * Every other op (reads, `api.call`, `sessions.start`, `tasks.handoff`, which is once per hub task by itself) is
 * unordered. Replies go up as they are ready; the hub matches them by request id.
 *
 * `appLinkSeams.serialDispatch` restores one-at-a-time answering: the proof's mutant.
 */
import type { AppLinkDownFrame, AppLinkUpItem } from '../../../packages/sdk/src/hub/app-link/index.ts';
import { appLinkSeams } from './seams.ts';

type RequestFrame = Extract<AppLinkDownFrame, { type: 'request' }>;

/** How many of the hub's requests are answered at once. */
export const APP_LINK_MAX_IN_FLIGHT = 16;

const str = (value: unknown): string | null => (typeof value === 'string' && value !== '' ? value : null);

/** The key a request is ordered under (null: unordered). */
export function orderKeyOf(request: unknown): string | null {
  if (typeof request !== 'object' || request === null) return null;
  const record = request as Readonly<Record<string, unknown>>;
  switch (record['op']) {
    case 'events.subscribe':
    case 'events.unsubscribe': {
      const id = str(record['subscriptionId']);
      return id === null ? null : `subscription:${id}`;
    }
    case 'sessions.steer':
    case 'sessions.stop': {
      const id = str(record['sessionId']);
      return id === null ? null : `session:${id}`;
    }
    case 'projects.linkJob':
    case 'projects.unlinkJob': {
      const id = str(record['projectId']);
      return id === null ? null : `job:${id}`;
    }
    // 2.2: keystrokes and sizes of one terminal reach it in the order the hub sent them.
    case 'terminals.input':
    case 'terminals.resize': {
      const id = str(record['terminalId']);
      return id === null ? null : `terminal:${id}`;
    }
    // P.10 (cc354): a test run's game server is closed only after it was opened.
    case 'testRun.gameServer.open':
    case 'testRun.gameServer.state':
    case 'testRun.gameServer.close': {
      const id = str(record['runId']);
      return id === null ? null : `gameRun:${id}`;
    }
    default:
      return null;
  }
}

export interface DispatcherOptions {
  /** Answers one request (never throws: a refusal is a reply). */
  readonly answer: (frame: RequestFrame) => Promise<AppLinkUpItem>;
  /** Sends a reply up. */
  readonly send: (reply: AppLinkUpItem) => Promise<unknown>;
  /** A reply that could not be answered or sent. */
  readonly onError: (error: unknown, frame: RequestFrame) => void;
  readonly maxInFlight?: number;
}

export class RequestDispatcher {
  readonly #options: DispatcherOptions;
  /** Requests waiting for a free slot, in arrival order. */
  readonly #waiting: RequestFrame[] = [];
  /** The last request of each ordered key, still running or waiting: the next of that key starts after it. */
  readonly #tails = new Map<string, Promise<void>>();
  /** An ordered request's release: the next of its key may start once it is answered. */
  readonly #finished = new WeakMap<RequestFrame, () => void>();
  #inFlight = 0;

  constructor(options: DispatcherOptions) {
    this.#options = options;
  }

  /** How many requests are being answered now. */
  get inFlight(): number {
    return this.#inFlight;
  }

  /** How many wait for a slot. */
  get waiting(): number {
    return this.#waiting.length;
  }

  #bound(): number {
    return appLinkSeams.serialDispatch() ? 1 : Math.max(1, this.#options.maxInFlight ?? APP_LINK_MAX_IN_FLIGHT);
  }

  /** Takes a request frame; its reply goes up once answered. */
  submit(frame: RequestFrame): void {
    const key = orderKeyOf(frame.request);
    if (key === null) {
      this.#enqueue(frame);
      return;
    }
    // An ordered request waits for the one before it of the same key, then takes a slot like any other.
    const before = this.#tails.get(key) ?? Promise.resolve();
    const mine = before.then(
      () =>
        new Promise<void>((done) => {
          this.#enqueue(frame, done);
        }),
    );
    this.#tails.set(key, mine);
    void mine.finally(() => {
      if (this.#tails.get(key) === mine) this.#tails.delete(key);
    });
  }

  #enqueue(frame: RequestFrame, finished?: () => void): void {
    if (finished !== undefined) this.#finished.set(frame, finished);
    this.#waiting.push(frame);
    this.#pump();
  }

  #pump(): void {
    while (this.#inFlight < this.#bound() && this.#waiting.length > 0) {
      const frame = this.#waiting.shift() as RequestFrame;
      this.#inFlight += 1;
      void this.#run(frame).finally(() => {
        this.#inFlight -= 1;
        this.#finished.get(frame)?.();
        this.#finished.delete(frame);
        this.#pump();
      });
    }
  }

  async #run(frame: RequestFrame): Promise<void> {
    try {
      await appLinkSeams.beforeAnswer(frame.request);
      const reply = await this.#options.answer(frame);
      // The reply's post is not awaited for the slot: posts are sequenced one batch at a time on their own (runner),
      // and a slot waiting on that chain would make a slow post a stall again.
      void this.#options.send(reply).catch((error: unknown) => {
        this.#options.onError(error, frame);
      });
    } catch (error) {
      this.#options.onError(error, frame);
    }
  }
}
