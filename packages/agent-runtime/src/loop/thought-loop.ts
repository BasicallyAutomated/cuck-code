/**
 * A thought loop inside ONE model call (2026-12-21). The case it was made for: one qwen4 call reasoned for 8 minutes where its other calls took
 * 30-80 s, and the person had to stop the turn. The round-level breaker (./loop-breaker.ts) only looks between calls;
 * this looks at the stream itself.
 *
 * The text is split into units (lines, and sentences within them); the tail loops when its last `times` blocks of `p`
 * units are alike, block after block, for some `p`. Alike: equal once lower-cased with runs of white space folded, or
 * nearly equal (character-bigram Dice at least `similarity`) with the same numbers in the same order, so a typo does
 * not hide a loop but an enumeration is never one ("0% { … }", "50% { … }" keyframes; "step 1", "step 2": the one
 * false alarm over 9,793 real reasoning steps on apphost until numbers had to match).
 * A block must be at least `minBlockChars` long: "Hmm." six times is not a thought.
 *
 * Pure. `thoughtLoopWatch` looks again only after `CHECK_EVERY_CHARS` more characters, over the last `TAIL_CHARS`.
 */

export interface ThoughtLoopSettings {
  /** This many alike blocks in a row is a loop. */
  readonly times: number;
  /** The shortest block (characters, normalised) that counts. */
  readonly minBlockChars: number;
  /** The longest block (characters, normalised) looked for. */
  readonly maxBlockChars: number;
  /** How alike two units must be (0 to 1, character bigrams) when not equal. */
  readonly similarity: number;
}

export const DEFAULT_THOUGHT_LOOP: ThoughtLoopSettings = {
  times: 6,
  minBlockChars: 24,
  maxBlockChars: 4_000,
  similarity: 0.9,
};

/** The most units in a block looked for (a repeated paragraph of a few sentences). */
const MAX_BLOCK_UNITS = 40;
/** How much new text arrives before the watch looks again. */
export const CHECK_EVERY_CHARS = 256;
/** How far back the watch looks (enough for `times` blocks of `maxBlockChars`, and a little over). */
const TAIL_CHARS = 30_000;

export interface ThoughtLoop {
  /** One copy of the repeated block, as written (trimmed). */
  readonly block: string;
  /** How many alike blocks in a row were found (at least `times`). */
  readonly times: number;
  /** Where in the text the first copy ends: what came before the loop and one copy of it is `text.slice(0, keepTo)`. */
  readonly keepTo: number;
}

interface Unit {
  readonly norm: string;
  /** Its numbers, in order (two units with different numbers are never alike). */
  readonly digits: string;
  readonly start: number;
  readonly end: number;
}

const normalise = (text: string): string => text.toLowerCase().replace(/\s+/g, ' ').trim();

/** The text's complete units (a line, or a sentence ending in . ! or ?), with where each is; an unfinished last one is left out. */
function unitsOf(text: string, offset: number): Unit[] {
  const units: Unit[] = [];
  // A sentence ends at . ! or ? before white space (not inside `terrain-height.ts` or `1.5`), a line at its newline.
  const pattern = /(?:[^\n.!?]|[.!?]+(?=[^\s.!?]))*(?:[.!?]+(?=\s|$)|\n)/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text)) !== null) {
    if (match[0] === '') {
      pattern.lastIndex += 1;
      continue;
    }
    const norm = normalise(match[0]);
    if (norm !== '')
      units.push({
        norm,
        digits: (norm.match(/\d+/g) ?? []).join(' '),
        start: offset + match.index,
        end: offset + match.index + match[0].length,
      });
  }
  return units;
}

function bigrams(text: string): Map<string, number> {
  const counts = new Map<string, number>();
  for (let i = 0; i < text.length - 1; i += 1) {
    const pair = text.slice(i, i + 2);
    counts.set(pair, (counts.get(pair) ?? 0) + 1);
  }
  return counts;
}

/** Character-bigram Dice coefficient (1: the same bigrams). */
export function diceSimilarity(a: string, b: string): number {
  if (a === b) return 1;
  if (a.length < 2 || b.length < 2) return 0;
  const left = bigrams(a);
  let shared = 0;
  for (const [pair, count] of bigrams(b)) shared += Math.min(count, left.get(pair) ?? 0);
  return (2 * shared) / (a.length - 1 + (b.length - 1));
}

/** The loop at the end of `text`, or null. */
export function thoughtLoopAt(text: string, settings: ThoughtLoopSettings = DEFAULT_THOUGHT_LOOP): ThoughtLoop | null {
  const offset = Math.max(0, text.length - TAIL_CHARS);
  const units = unitsOf(text.slice(offset), offset);
  const alike = (a: Unit, b: Unit): boolean =>
    a.norm === b.norm ||
    (a.digits === b.digits &&
      Math.min(a.norm.length, b.norm.length) / Math.max(a.norm.length, b.norm.length) >= settings.similarity &&
      diceSimilarity(a.norm, b.norm) >= settings.similarity);
  const last = units.length - 1;
  for (let size = 1; size <= MAX_BLOCK_UNITS && size * settings.times <= units.length; size += 1) {
    let chars = 0;
    for (let i = 0; i < size; i += 1) chars += (units[last - i]?.norm.length ?? 0) + 1;
    if (chars < settings.minBlockChars || chars > settings.maxBlockChars) continue;
    // Compare every unit of the last (times - 1) blocks with the same unit one block earlier.
    let alikeUnits = 0;
    while (alikeUnits + size <= last) {
      const a = units[last - alikeUnits];
      const b = units[last - alikeUnits - size];
      if (a === undefined || b === undefined || !alike(a, b)) break;
      alikeUnits += 1;
    }
    const blocks = Math.floor(alikeUnits / size) + 1;
    if (blocks < settings.times) continue;
    const first = last - blocks * size + 1;
    const firstUnit = units[first];
    const firstEnd = units[first + size - 1];
    if (firstUnit === undefined || firstEnd === undefined) continue;
    return { block: text.slice(firstUnit.start, firstEnd.end).trim(), times: blocks, keepTo: firstEnd.end };
  }
  return null;
}

/** Watches a growing text: `look(textSoFar)` answers the loop once, when one is there (looking every so often). */
export function thoughtLoopWatch(settings: ThoughtLoopSettings = DEFAULT_THOUGHT_LOOP): {
  look(text: string): ThoughtLoop | null;
} {
  let lookedAt = 0;
  return {
    look(text) {
      if (text.length - lookedAt < CHECK_EVERY_CHARS) return null;
      lookedAt = text.length;
      return thoughtLoopAt(text, settings);
    },
  };
}

/** A block cut short for a note (one line, at most `max` characters). */
export function blockExcerpt(block: string, max = 160): string {
  const line = block.replace(/\s+/g, ' ').trim();
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
}
