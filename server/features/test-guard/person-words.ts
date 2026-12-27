/**
 * The person's own words in a session, for `declare_test_update` (./follow.ts; 2026-12-09): a test may follow a
 * behaviour change only when the PERSON asked for it, so the agent's quote is checked against what they wrote, and
 * nothing else. Trusted: a turn's input the person sent, and the messages they sent while a turn ran (`steers`). Never
 * trusted: the supervisor's checks (they restate the goal in the app's words), a chat another chat started or woke
 * (`[Started by …]`, `[Woken by …]`: an agent's brief or message), a background-work report (a worker's words), a
 * deploy's note, and a worker's own turns (its input is its lead agent's brief): a worker's person is its line's top.
 */
import type { Turn } from '@cuckcode/agent-runtime';
import { BACKGROUND_REPORT } from '../sessions/crew-report-back.ts';
import { isSupervisorInput } from '../sessions/system-notes.ts';

/** Whether a turn's input is the person's own words (not the app's, an agent's or a worker's). */
export function isPersonInput(input: string): boolean {
  // How the app opens a turn whose words are not the person's (../sessions/session-control.ts, system-notes.ts).
  const notThePerson = ['[Started by ', '[Woken by ', BACKGROUND_REPORT, '[deploy] '];
  return !isSupervisorInput(input) && !notThePerson.some((opening) => input.startsWith(opening));
}

/** The person's words in `turns`: their inputs (when `inputs`: a top session's) and what they sent mid-turn. */
export function personWordsOf(turns: readonly Turn[], inputs: boolean): readonly string[] {
  const words: string[] = [];
  for (const turn of turns) {
    if (inputs && isPersonInput(turn.input)) words.push(turn.input);
    for (const steer of turn.steers ?? []) words.push(steer.text);
  }
  return words.filter((text) => text.trim() !== '');
}

/** Quotes compared as words: case, quotation marks, dashes and spacing aside. */
const normalized = (text: string): string =>
  text
    .toLowerCase()
    .replace(/[‘’“”"'`«»]/g, '')
    .replace(/[–—]/g, '-')
    .replace(/\s+/g, ' ')
    .trim();

/** The fewest characters a quote must keep (a word or two would match anything). */
export const MIN_QUOTE_CHARS = 8;

/** Whether `quote` is (a part of) one of the person's messages; its trailing punctuation aside. */
export function quoteMatches(quote: string, words: readonly string[]): boolean {
  const wanted = normalized(quote).replace(/[.,;:!?…]+$/, '');
  if (wanted.length < MIN_QUOTE_CHARS) return false;
  return words.some((message) => normalized(message).includes(wanted));
}
