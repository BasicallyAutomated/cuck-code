/**
 * Change notes (A4g.11): every new version of a workflow, a placement policy, a kit or a harness says in plain words
 * what changed and why. A version without one is refused, so the history reads as a story rather than a list of
 * digests. "Plain words" is checked loosely: at least three words, not just punctuation or a digest.
 */

const MIN_WORDS = 3;
const MAX_NOTE = 500;

/** Why a note will not do, or null. */
export function noteProblem(note: string): string | null {
  const text = note.trim();
  if (text === '') return 'Say what changed and why: a new version needs a note.';
  if (text.length > MAX_NOTE) return `A note is at most ${String(MAX_NOTE)} characters.`;
  const words = text.split(/\s+/).filter((word) => /\p{L}/u.test(word));
  if (words.length < MIN_WORDS) return 'Say what changed and why in a few plain words (at least three).';
  return null;
}
