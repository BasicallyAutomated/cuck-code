/**
 * A finished turn's reasoning kept as one saved event per stretch, not one per streamed delta (design notes turn
 * 802, "that's your call"; 2026-12-09: 4.55M of the 4.9M `agent_turn_events` rows, about 2.3 GB of the 6.5 GB
 * database, were reasoning deltas of a few characters each).
 *
 * A stretch of consecutive `thinking.delta` rows becomes ONE row, at the stretch's first seq: its `text` the deltas'
 * texts end to end, its `at` the first delta's, and `pieces` how to cut it back: each delta's length (UTF-16 units)
 * and its `at` less the row's (`[length]` when the delta said no time). The reader that hands deltas to the reasoning
 * fold cuts it back (`thinkingPiecesOf`, ./view.ts), so a replay sends the same stream events, one for one, as before:
 * the same parts at the same counts (a hub that resumes with `resumeAfter` holds a COUNT of them) and the same
 * reasoning times. Every other row (its seq, event and created_at) is left as it was; the seqs a stretch leaves out
 * are a gap, which only a running turn's reload would mind (./live.ts › reopen), and a running turn is never squashed.
 *
 * Only a finished run is squashed (`runFinished`); a stretch is cut at `MAX_PIECES` deltas, so each squash is one
 * bounded transaction; squashing a squashed run finds nothing to do. Pure, and imports nothing at run time, so the
 * backfill (./thinking-squash-backfill.ts) runs it as a plain script inside the serve container.
 */

/** One saved event of a run, as stored: its offset and its JSON text. */
export interface SavedEventRow {
  readonly seq: number;
  readonly event: string;
}

/** One delta of a stretch: its text and when it arrived (the runtime clock's ms), when it said. */
export interface ThinkingPiece {
  readonly text: string;
  readonly at?: number;
}

/** One stretch squashed: the row that carries it (its first) before and after, and the rows it leaves out. */
export interface SquashChunk {
  readonly seq: number;
  readonly before: string;
  readonly after: string;
  readonly removed: readonly number[];
  /** Bytes of event text (UTF-8) the stretch no longer holds: the removed rows' and what the first row shrank by. */
  readonly bytes: number;
}

/** The most deltas one saved row stands for (a longer stretch is several rows): at most this many rows per squash. */
export const MAX_PIECES = 5_000;

const THINKING_PREFIX = '{"type":"thinking.delta"';
const DELTA_KEYS = new Set(['type', 'turnId', 'text', 'at', 'pieces']);

type Json = Readonly<Record<string, unknown>>;

const isRecord = (value: unknown): value is Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** A saved event's pieces: `pieces` cut back over `text`, or null when they do not fit it (never trusted blindly). */
function cutBack(text: string, at: number | undefined, pieces: unknown): ThinkingPiece[] | null {
  if (!Array.isArray(pieces)) return null;
  const out: ThinkingPiece[] = [];
  let offset = 0;
  for (const piece of pieces as readonly unknown[]) {
    if (!Array.isArray(piece) || piece.length < 1 || piece.length > 2) return null;
    const [length, dt] = piece as readonly unknown[];
    if (typeof length !== 'number' || !Number.isInteger(length) || length < 1) return null;
    const slice = text.slice(offset, offset + length);
    offset += length;
    if (piece.length === 1) out.push({ text: slice });
    else if (typeof dt === 'number' && Number.isFinite(dt) && at !== undefined) out.push({ text: slice, at: at + dt });
    else return null;
  }
  return offset === text.length ? out : null;
}

/**
 * A `thinking.delta` event as the deltas it stands for: itself, or a squashed stretch cut back into its deltas (a
 * malformed `pieces` reads as one delta of the whole text, so nothing is ever dropped).
 */
export function thinkingPiecesOf(event: { readonly text: string; readonly at?: number }): readonly ThinkingPiece[] {
  const pieces = (event as { readonly pieces?: unknown }).pieces;
  const whole = event.at === undefined ? { text: event.text } : { text: event.text, at: event.at };
  if (pieces === undefined) return [whole];
  return cutBack(event.text, event.at, pieces) ?? [whole];
}

interface Delta {
  readonly turnId: string | undefined;
  /** Its deltas with text (an empty one draws nothing: the fold skips it, time and all). */
  readonly pieces: readonly ThinkingPiece[];
}

/** A row this squash may merge: a reasoning delta with nothing on it but the fields it knows, else null. */
function deltaOf(json: string): Delta | null {
  if (!json.startsWith(THINKING_PREFIX)) return null;
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch {
    return null;
  }
  if (!isRecord(value) || value['type'] !== 'thinking.delta') return null;
  if (Object.keys(value).some((key) => !DELTA_KEYS.has(key))) return null;
  const { turnId, text, at, pieces } = value;
  if (typeof text !== 'string') return null;
  if (turnId !== undefined && typeof turnId !== 'string') return null;
  if (at !== undefined && (typeof at !== 'number' || !Number.isFinite(at))) return null;
  const all = pieces === undefined ? [at === undefined ? { text } : { text, at }] : cutBack(text, at, pieces);
  if (all === null) return null;
  return { turnId, pieces: all.filter((piece) => piece.text !== '') };
}

/** Whether `at` is kept exactly as an offset from `base` (it always is for whole milliseconds). */
const exact = (base: number | undefined, at: number | undefined): boolean =>
  base === undefined || at === undefined || base + (at - base) === at;

/** The one event a stretch is saved as (`type` first: readers pick rows by `like '{"type":"…'`). */
function encode(turnId: string | undefined, pieces: readonly ThinkingPiece[]): string {
  const text = pieces.map((piece) => piece.text).join('');
  const base = pieces.find((piece) => piece.at !== undefined)?.at;
  const head = { type: 'thinking.delta', ...(turnId === undefined ? {} : { turnId }), text };
  if (pieces.length <= 1) return JSON.stringify(base === undefined ? head : { ...head, at: base });
  const cuts = pieces.map((piece) =>
    piece.at === undefined || base === undefined ? [piece.text.length] : [piece.text.length, piece.at - base],
  );
  return JSON.stringify({ ...head, ...(base === undefined ? {} : { at: base }), pieces: cuts });
}

const utf8 = new TextEncoder();
const bytesOf = (text: string): number => utf8.encode(text).length;

interface OpenStretch {
  readonly turnId: string | undefined;
  readonly rows: SavedEventRow[];
  readonly pieces: ThinkingPiece[];
  base: number | undefined;
}

/**
 * The squash of one run's saved events (`rows`, in seq order): each stretch of two or more consecutive reasoning deltas
 * of one turn as one row. A stretch ends at any other event, at another turn id, before a delta whose time would not
 * be kept exactly, and before it would stand for more than `maxPieces` deltas; so a run squashed once has nothing
 * left to do (two adjacent rows of a cut stretch never fit together again).
 */
export function squashPlan(rows: readonly SavedEventRow[], maxPieces = MAX_PIECES): SquashChunk[] {
  const chunks: SquashChunk[] = [];
  const close = (stretch: OpenStretch | null): void => {
    if (stretch === null || stretch.rows.length < 2) return;
    const [first, ...rest] = stretch.rows;
    if (first === undefined) return;
    const after = encode(stretch.turnId, stretch.pieces);
    const removedBytes = rest.reduce((sum, row) => sum + bytesOf(row.event), 0);
    chunks.push({
      seq: first.seq,
      before: first.event,
      after,
      removed: rest.map((row) => row.seq),
      bytes: removedBytes + bytesOf(first.event) - bytesOf(after),
    });
  };
  const firstAt = (pieces: readonly ThinkingPiece[]): number | undefined =>
    pieces.find((piece) => piece.at !== undefined)?.at;
  let open: OpenStretch | null = null;
  for (const row of rows) {
    const delta = deltaOf(row.event);
    if (delta === null) {
      close(open);
      open = null;
      continue;
    }
    const base: number | undefined = open?.base ?? firstAt(delta.pieces);
    if (
      open !== null &&
      open.turnId === delta.turnId &&
      open.pieces.length + delta.pieces.length <= maxPieces &&
      delta.pieces.every((piece) => exact(base, piece.at))
    ) {
      open.rows.push(row);
      open.pieces.push(...delta.pieces);
      open.base = base;
      continue;
    }
    close(open);
    open = { turnId: delta.turnId, rows: [row], pieces: [...delta.pieces], base: firstAt(delta.pieces) };
  }
  close(open);
  return chunks;
}

/**
 * Whether a run's saved events say it is over: its last `turn.ended` comes after its last `turn.started` and ends it
 * (`done`, `stopped`, `failed`, `interrupted`; a drain's `running` end is a pause the next launch continues). `turnId`:
 * the turn its last start names (the caller checks the turn's own row too), null when none is saved.
 */
export function runFinished(rows: readonly SavedEventRow[]): {
  readonly finished: boolean;
  readonly turnId: string | null;
} {
  let turnId: string | null = null;
  let ended = false;
  for (const row of rows) {
    if (!row.event.startsWith('{"type":"turn.')) continue;
    let value: unknown;
    try {
      value = JSON.parse(row.event);
    } catch {
      continue;
    }
    if (!isRecord(value)) continue;
    if (value['type'] === 'turn.started') {
      ended = false;
      if (typeof value['turnId'] === 'string') turnId = value['turnId'];
    } else if (value['type'] === 'turn.ended') {
      const turn = value['turn'];
      const status = isRecord(turn) ? turn['status'] : undefined;
      ended = typeof status === 'string' && status !== 'running';
    }
  }
  return { finished: ended, turnId };
}
