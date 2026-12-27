/**
 * The batches up, coalesced (hub API 2.8; ./runner.ts). Every batch is signed and sequenced and goes up one at a time,
 * so before this every caller's items were their own POST: a reply, an event, each tunnel's batch, one HTTPS round trip
 * each, in a line. A page tunnel (the app's UI inside AutoHUB) makes that line long: a cold start is ~100 small
 * requests. Now:
 *  - a post while no batch is in flight goes up at once, alone (nothing waits for company: the first chunk of an
 *    answer is never held back);
 *  - posts made while a batch is in flight wait, and go up TOGETHER in the next batch, in the order they were made,
 *    up to `maxItems` items and `maxBytes` of JSON (well under the hub's 4 MiB batch ceiling). One post is never split:
 *    a post larger than the bounds goes up alone, as it did before;
 *  - each post's promise settles with its own batch's answer: the receipt (every caller of one batch gets the same
 *    one, and reads only what it sent: `acceptedRows` names rows by id), or that batch's error;
 *  - a post is checked by the caller before it is queued (the runner's secret check), so one caller's refusal never
 *    fails another's items;
 *  - the hub handles a batch's items by kind (replies, then events, leases, game sockets, tunnels), each kind in
 *    order: posts that share a batch keep their order within a kind, which is all any caller relies on.
 */
export interface CoalescerOptions<Item, Receipt> {
  /** Sends one batch (signed and sequenced by the caller). */
  readonly send: (items: readonly Item[]) => Promise<Receipt>;
  /** The most items in one batch (default 256). */
  readonly maxItems?: number;
  /** The most JSON bytes (UTF-8) in one batch (default 3 MiB). */
  readonly maxBytes?: number;
}

interface Waiting<Item, Receipt> {
  readonly items: readonly Item[];
  readonly bytes: number;
  readonly resolve: (receipt: Receipt) => void;
  readonly reject: (error: unknown) => void;
}

export const COALESCE_MAX_ITEMS = 256;
export const COALESCE_MAX_BYTES = 3 * 1024 * 1024;

export class BatchCoalescer<Item, Receipt> {
  readonly #send: (items: readonly Item[]) => Promise<Receipt>;
  readonly #maxItems: number;
  readonly #maxBytes: number;
  readonly #waiting: Waiting<Item, Receipt>[] = [];
  #running = false;
  /** The batch in flight, settled or not (null: none). */
  #inFlight: Promise<unknown> | null = null;
  /** Batches sent (the bench and the proof read it). */
  batches = 0;

  constructor(options: CoalescerOptions<Item, Receipt>) {
    this.#send = options.send;
    this.#maxItems = options.maxItems ?? COALESCE_MAX_ITEMS;
    this.#maxBytes = options.maxBytes ?? COALESCE_MAX_BYTES;
  }

  /** Posts are waiting for the batch in flight. */
  get waiting(): number {
    return this.#waiting.length;
  }

  /** Sends `items` in the next batch, with whatever else is waiting; settles with that batch's answer. */
  post(items: readonly Item[]): Promise<Receipt> {
    return new Promise<Receipt>((resolve, reject) => {
      this.#waiting.push({ items, bytes: Buffer.byteLength(JSON.stringify(items)), resolve, reject });
      this.#pump();
    });
  }

  /**
   * Waits for the batch in flight to settle, at most `ms` (the app stopping: its answer is written to the database,
   * which closes next; 2026-11-25 a batch landed after it closed, "driver has already been destroyed").
   */
  async idle(ms: number): Promise<void> {
    const flight = this.#inFlight;
    if (flight === null) return;
    let timer: NodeJS.Timeout | undefined;
    await Promise.race([
      flight.catch(() => undefined),
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, ms);
        timer.unref();
      }),
    ]);
    clearTimeout(timer);
  }

  /** Every waiting post fails with `error` (the link dropped); the batch in flight settles on its own. */
  failWaiting(error: unknown): void {
    for (const waiting of this.#waiting.splice(0)) waiting.reject(error);
  }

  #take(): Waiting<Item, Receipt>[] {
    const taken: Waiting<Item, Receipt>[] = [];
    let items = 0;
    let bytes = 0;
    for (const next of this.#waiting) {
      if (taken.length > 0 && (items + next.items.length > this.#maxItems || bytes + next.bytes > this.#maxBytes))
        break;
      taken.push(next);
      items += next.items.length;
      bytes += next.bytes;
    }
    this.#waiting.splice(0, taken.length);
    return taken;
  }

  #pump(): void {
    if (this.#running || this.#waiting.length === 0) return;
    this.#running = true;
    const taken = this.#take();
    this.batches += 1;
    // Called now, synchronously: a post onto an idle line goes up at once.
    let sending: Promise<Receipt>;
    try {
      sending = this.#send(taken.flatMap((waiting) => waiting.items));
    } catch (error) {
      sending = Promise.reject(error instanceof Error ? error : new Error(String(error)));
    }
    this.#inFlight = sending;
    void sending
      .then(
        (receipt) => {
          for (const waiting of taken) waiting.resolve(receipt);
        },
        (error: unknown) => {
          for (const waiting of taken) waiting.reject(error);
        },
      )
      .finally(() => {
        this.#running = false;
        if (this.#inFlight === sending) this.#inFlight = null;
        this.#pump();
      });
  }
}
