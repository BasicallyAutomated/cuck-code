/**
 * The refute pass (A5.48; docs/architecture/code-review.md § The refute pass): a reviewer's finding reaches the coder
 * only when it survives two checks.
 *
 *  1. **Anchored** (mechanical): a finding must name a changed file and, when it names a line, a line inside the
 *     change, a few lines of slack either side. A line the diff never touched (or a file it never showed, or a line
 *     that is no line) is a guess about code the reviewer did not see: dropped.
 *  2. **Not refuted** (one model call per finding): a second, separate call is asked to refute it against the diff.
 *     A refuted finding is dropped with the refuter's reason; one whose refutation cannot be read stands (a real
 *     defect is never dropped because a call failed).
 *
 * The program's evidence for both: up to a quarter of a reviewer's suggestions on correct code are wrong, so a verify
 * pass and a precision floor are what make a reviewer worth listening to.
 */
import type { ReviewFinding } from '../quality/ports.ts';
import { parseRefutation, REFUTE_SYSTEM, refuteUserPrompt, type ReviewBrief } from './prompt.ts';

/**
 * What became of one finding (the store keeps every one, the coder hears only `returned`). `capped`: past the refute
 * pass's cap, so never checked and never sent back (the most severe go first).
 */
export type FindingFate = 'returned' | 'refuted' | 'unanchored' | 'below-threshold' | 'repeated' | 'capped';

export interface JudgedFinding {
  readonly finding: ReviewFinding;
  readonly fate: FindingFate;
  /** Why (the refuter's line, the threshold, the earlier return), or null. */
  readonly reason: string | null;
}

/** Lines either side of a hunk a finding may still point at. */
export const ANCHOR_SLACK = 3;
/** At most this many findings are refuted (and so returned) per review. */
export const MAX_REFUTED = 8;

/**
 * Whether a finding points inside the change. A file the change does not hold is outside it; a line that could not
 * be read (`lineReadable` false) is too. A finding with no line is about the file as a whole; a file whose spans are
 * not numbered (an edit known only from its tool call) cannot be checked by line, so it stands.
 */
export function anchored(
  finding: ReviewFinding,
  spans: ReadonlyMap<string, readonly (readonly [number, number])[]>,
  lineReadable = true,
): boolean {
  const ranges = spans.get(finding.path);
  if (ranges === undefined || !lineReadable) return false;
  if (finding.line === null) return true;
  if (ranges.length === 0 || ranges.every(([start]) => start === 0)) return true;
  const line = finding.line;
  return ranges.some(([start, end]) => line >= start - ANCHOR_SLACK && line <= end + ANCHOR_SLACK);
}

/** One model call: system and user text in, the answer's text out. */
export type AskModel = (system: string, user: string, signal: AbortSignal) => Promise<string>;

/** Each finding put to the refuter, one call each, in order (a failed call leaves its finding standing). */
export async function refuteFindings(input: {
  readonly findings: readonly ReviewFinding[];
  /** What the reviewer read (the refuter reads the same, never a transcript). */
  readonly brief: ReviewBrief;
  readonly ask: AskModel;
  readonly signal: AbortSignal;
}): Promise<readonly JudgedFinding[]> {
  const judged: JudgedFinding[] = [];
  for (const finding of input.findings) {
    if (input.signal.aborted) break;
    const answer = await input
      .ask(REFUTE_SYSTEM, refuteUserPrompt(input.brief, finding), input.signal)
      .then(parseRefutation)
      .catch(() => null);
    if (answer === null) judged.push({ finding, fate: 'returned', reason: 'the refute pass gave no answer' });
    else if (answer.holds)
      judged.push({ finding, fate: 'returned', reason: answer.reason === '' ? null : answer.reason });
    else judged.push({ finding, fate: 'refuted', reason: answer.reason === '' ? 'refuted' : answer.reason });
  }
  return judged;
}
