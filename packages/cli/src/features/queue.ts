/**
 * Messages typed while a turn runs (A5.15): they wait in line and go one at a time when the turn ends. A turn the
 * person stopped with Ctrl+C drops the line instead (they stopped to say something else), and says how many.
 */
export const MAX_QUEUED = 20;

export class MessageQueue {
  readonly #items: string[] = [];

  /** The place in line (1 is next), or null when the line is full. */
  push(text: string): number | null {
    if (this.#items.length >= MAX_QUEUED) return null;
    this.#items.push(text);
    return this.#items.length;
  }

  get size(): number {
    return this.#items.length;
  }

  /** What is waiting, next first (a copy). */
  get items(): readonly string[] {
    return [...this.#items];
  }

  shift(): string | undefined {
    return this.#items.shift();
  }

  clear(): number {
    const dropped = this.#items.length;
    this.#items.length = 0;
    return dropped;
  }
}

/** What to do when a turn ends: send the next message, or drop the line when the turn was stopped. */
export function afterTurn(
  queue: MessageQueue,
  end: string,
): { readonly next: string | null; readonly dropped: number } {
  if (end === 'stopped') return { next: null, dropped: queue.clear() };
  return { next: queue.shift() ?? null, dropped: 0 };
}
