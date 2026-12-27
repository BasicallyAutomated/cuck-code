/** What a choice says to the session and where its page is (A2c.6). Pure: ./choices.ts has the rules. */
import type { ChoiceOption } from '../../../src/api/contract/index.ts';

/** The text the session receives as the person's answer (pure; the model reads exactly this). */
export function pickMessage(question: string, option: ChoiceOption): string {
  const detail = option.description === null ? '' : ` — ${option.description}`;
  return `My pick for “${question}”: ${option.id}, ${option.title}${detail}. Go ahead with that one.`;
}

export const choicesPath = (id: string): string => `/code?choices=${id}`;
