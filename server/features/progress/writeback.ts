/**
 * Writing an answer back into the plan (A2b.18). The answer is appended as ONE indented bullet under the line it
 * unblocks (`- answered 2026-11-16: Balanced (question batch-1-q1)`), and nothing else in the file is touched: the
 * `blocked on question …` clause stays as history and the line reads as unblocked because the parser sees the
 * answer. Pure and idempotent: a second application of the same answer changes nothing.
 */
import { answeredIn } from './blockers.ts';
import type { LedgerLine } from './ledger.ts';

export interface AnswerNote {
  readonly questionId: string;
  /** What the person chose or typed, one line. */
  readonly answer: string;
  /** `YYYY-MM-DD`, in the server's day. */
  readonly date: string;
}

const oneLine = (text: string): string =>
  text.replace(/\s+/g, ' ').replaceAll('`', "'").replaceAll('(', '[').replaceAll(')', ']').trim().slice(0, 300);

export function answerBullet(note: AnswerNote, indent: string): string {
  return `${indent}- answered ${note.date}: ${oneLine(note.answer) || 'answered'} (question ${note.questionId})`;
}

/** The file's text with the answer appended under each of `targets`; a line that already holds it is skipped. */
export function writeAnswer(text: string, targets: readonly LedgerLine[], note: AnswerNote): string {
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const rows = text.split(eol);
  // Bottom-up, so an insertion never moves a line that is still to be written.
  for (const line of [...targets].sort((a, b) => b.end - a.end)) {
    if (answeredIn(line).has(note.questionId)) continue;
    const bullet = line.detail.find((row) => /^\s+-\s/.test(row));
    const indent = bullet === undefined ? '  ' : (/^\s*/.exec(bullet)?.[0] ?? '  ');
    rows.splice(line.end + 1, 0, answerBullet(note, indent));
  }
  return rows.join(eol);
}
