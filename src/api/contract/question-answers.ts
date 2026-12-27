/**
 * The answers to questions asked together, as ONE message (2026-11-28: a reply asked two questions, each card
 * had its own Send, and the first Send started the next turn with that answer alone while the server marked every
 * open card answered by it). The page writes this message when the group's last card is answered; the server reads
 * it back to mark each card with its own answer (server/features/sessions/question-parts.ts). The agent, Claude Code
 * or this app's own, reads it as plain words.
 */
import type { QuestionAnswerDraft, QuestionPart } from './agent-parts.ts';

/** One answered question of a group, in words. */
export interface AnsweredQuestion {
  readonly question: string;
  readonly words: string;
}

const flat = (text: string): string => text.replace(/\s+/g, ' ').trim();

/** An answer in words: the picked choices' labels, then what was typed. */
export function answerWords(part: Pick<QuestionPart, 'options'>, answer: QuestionAnswerDraft): string {
  const labels = part.options.filter((option) => answer.optionIds.includes(option.id)).map((option) => option.label);
  const typed = answer.text === null ? '' : answer.text.trim();
  return [...labels, ...(typed === '' ? [] : [typed])].join(', ');
}

/** The group's answers as one message. */
export function answersMessage(answers: readonly AnsweredQuestion[]): string {
  return [
    `Answers to your ${String(answers.length)} questions:`,
    ...answers.map((answer, index) => `${String(index + 1)}. ${flat(answer.question)}\nAnswer: ${flat(answer.words)}`),
  ].join('\n\n');
}

/** The answers in a message `answersMessage` wrote, in order; none when it is something else (the person's own words). */
export function parseAnswersMessage(text: string): AnsweredQuestion[] {
  const body = text.replace(/\r\n/g, '\n');
  if (!/^Answers to your \d+ questions:\n/.test(body)) return [];
  const out: AnsweredQuestion[] = [];
  for (const match of body.matchAll(/^\d+\. (.*)\nAnswer: (.*)$/gm)) {
    out.push({ question: flat(match[1] ?? ''), words: flat(match[2] ?? '') });
  }
  return out;
}

/** The answer one card of a group gets from such a message: the one for its question, else the one at its place. */
export function answerFor(
  question: string,
  index: number,
  count: number,
  answers: readonly AnsweredQuestion[],
): string | null {
  const same = answers.find((answer) => answer.question === flat(question));
  if (same !== undefined) return same.words;
  return answers.length === count ? (answers[index]?.words ?? null) : null;
}
