/**
 * A reply's reasoning as parts (2026-11-22, the owner). A model streams its reasoning a token at a time; a reply shows it as ONE growing part
 * per model call: the first delta of a call adds a `thinking` part, the next ones grow that same part (a host sends
 * it again at the same index), and a call that comes after tool calls starts a new part. Text from the model closes
 * the call's reasoning (it gets its `durationMs`); the call's saved model step (`Step.thinking`, `thinkingMs`) is the
 * final word on its text and time, so a reply rebuilt from its steps carries the same parts.
 *
 * Growing a part is not announcing it every token: `announce` is false while the unsent tail is short, has no line
 * break and was last sent under a second ago (`REASONING_ANNOUNCE_MS`), so a host keeps `message.part` coarse (src/api/contract/stream.ts)
 * while its own copy of the parts always holds the whole text. Pure; one fold per reply.
 */
import type { Step } from '../types.ts';

/** The contract's thinking part (src/api/contract/messages.ts), the one shape both hosts share. */
export interface ThinkingPart {
  readonly type: 'thinking';
  readonly text: string;
  /** Set once the call's reasoning is over; absent while it is still in progress. */
  readonly durationMs?: number;
}

/** Where a fold writes: `add` appends a part and answers its index; `set` replaces one (announce: send it now). */
export interface ThinkingSink {
  add(part: ThinkingPart): number;
  set(index: number, part: ThinkingPart, announce: boolean): void;
}

/** A tail at least this long (or holding a line break) is sent at once; shorter ones wait for more. */
export const REASONING_ANNOUNCE_CHARS = 80;

/**
 * ...or once this long has passed since the last send, whatever its length (2026-11-25: a local model reasoning a
 * few characters at a time, with no line breaks, filled 80 characters every ~5 s, so the block sat still that long and
 * read as stuck). Measured by the deltas' own `at` (the runtime clock), so a replay groups them the same way.
 */
export const REASONING_ANNOUNCE_MS = 1_000;

/** The proof's seam: its negative control switches the time rule off (the fold before 2026-11-25). */
export const reasoningSeams = { announceMs: REASONING_ANNOUNCE_MS };

interface OpenBlock {
  readonly index: number;
  text: string;
  /** How much of `text` the sink has announced. */
  sent: number;
  /** When it was last announced (the runtime clock's ms; null: no delta said when). */
  sentAt: number | null;
  firstAt: number | null;
  lastAt: number | null;
  /** Text came after it (its duration is known); more reasoning in the same call reopens it. */
  closed: boolean;
}

const spanOf = (block: OpenBlock): number | undefined =>
  block.firstAt === null || block.lastAt === null ? undefined : Math.max(0, block.lastAt - block.firstAt);

const partOf = (text: string, durationMs: number | undefined): ThinkingPart =>
  durationMs === undefined ? { type: 'thinking', text } : { type: 'thinking', text, durationMs };

/** Folds one reply's reasoning deltas and model steps into one part per model call. */
export class ReasoningFold {
  #open: OpenBlock | null = null;

  /** A reasoning delta (`at`: when it arrived, the runtime clock's ms, when the event says). */
  delta(sink: ThinkingSink, text: string, at?: number): void {
    if (text === '') return;
    const block = this.#open;
    if (block === null) {
      const index = sink.add(partOf(text, undefined));
      this.#open = {
        index,
        text,
        sent: text.length,
        sentAt: at ?? null,
        firstAt: at ?? null,
        lastAt: at ?? null,
        closed: false,
      };
      return;
    }
    block.text += text;
    if (at !== undefined) {
      block.firstAt ??= at;
      block.sentAt ??= at;
      block.lastAt = at;
    }
    const reopened = block.closed;
    block.closed = false;
    // Never slice the growing text: `+=` makes a cons string and a slice flattens ALL of it, so every token copied
    // the whole reasoning so far (2026-12-20: 803k deltas took ~20 s to replay). The unsent tail is measured by length,
    // and a line break can only be in this delta: one in an earlier delta was announced when it came.
    const waited = at !== undefined && block.sentAt !== null && at - block.sentAt >= reasoningSeams.announceMs;
    const announce =
      reopened || waited || text.includes('\n') || block.text.length - block.sent >= REASONING_ANNOUNCE_CHARS;
    sink.set(block.index, partOf(block.text, undefined), announce);
    if (announce) {
      block.sent = block.text.length;
      if (at !== undefined) block.sentAt = at;
    }
  }

  /** The model started answering in words: the call's reasoning is over (sent whole, with its time). */
  close(sink: ThinkingSink): void {
    const block = this.#open;
    if (block === null || block.closed) return;
    block.closed = true;
    block.sent = block.text.length;
    sink.set(block.index, partOf(block.text, spanOf(block)), true);
  }

  /** Something else is about to be sent (a card, the turn's end): whatever reasoning is unsent goes first. */
  flush(sink: ThinkingSink): void {
    const block = this.#open;
    if (block === null || block.sent === block.text.length) return;
    block.sent = block.text.length;
    sink.set(block.index, partOf(block.text, block.closed ? spanOf(block) : undefined), true);
  }

  /**
   * The call's model step: its saved reasoning replaces the streamed part (or adds one when nothing streamed, a step
   * replayed from the store), and the next call starts a new part.
   */
  step(sink: ThinkingSink, step: Extract<Step, { kind: 'model' }>): void {
    const block = this.#open;
    this.#open = null;
    const text = step.thinking ?? block?.text ?? '';
    if (text === '') return;
    const part = partOf(text, step.thinkingMs ?? (block === null ? undefined : spanOf(block)));
    if (block === null) sink.add(part);
    else sink.set(block.index, part, true);
  }
}

/** A model step's reasoning as its part (a reply rebuilt from its saved steps), or null when it has none. */
export function thinkingPartOfStep(step: Step): ThinkingPart | null {
  if (step.kind !== 'model' || step.thinking === undefined || step.thinking === '') return null;
  return partOf(step.thinking, step.thinkingMs);
}
