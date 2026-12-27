/**
 * Questions a reply asks together (2026-11-28: two question cards each with its own Send, and the first Send
 * started the next turn with one answer). On the page, the open cards of one reply are a GROUP: each card's answer is
 * saved here, and the last one sends every answer in one message (../../../api/contract/question-answers.ts). A
 * single open card sends at once, as before.
 */
import type { Message, QuestionAnswerDraft, QuestionPart } from '../../../api/contract/index.ts';
import { hasPartOfType } from './part-index.ts';

/** Saved answers, by question card id. */
export type QuestionDrafts = Readonly<Record<string, QuestionAnswerDraft>>;

const isQuestion = (part: { readonly type: string }): part is QuestionPart => part.type === 'question';

/** The open question cards of the reply that holds `questionId`, in order (empty: no such open card). */
export function openGroupOf(messages: readonly Message[], questionId: string): QuestionPart[] {
  for (const message of messages) {
    const questions = (message.parts ?? []).filter(isQuestion);
    if (!questions.some((part) => part.id === questionId)) continue;
    return questions.filter((part) => part.status === 'pending');
  }
  return [];
}

const sameGroup = (a: QuestionPart['group'], b: QuestionPart['group']): boolean =>
  a === undefined || b === undefined
    ? a === b
    : a.index === b.index && a.count === b.count && a.unanswered === b.unanswered;
const sameDraft = (a: QuestionAnswerDraft | undefined, b: QuestionAnswerDraft | undefined): boolean =>
  a === undefined || b === undefined ? a === b : a.text === b.text && a.optionIds.join() === b.optionIds.join();

/** One reply's cards in the group view: each open card of a group marked, every other card plain. */
function groupedParts(parts: NonNullable<Message['parts']>, drafts: QuestionDrafts): NonNullable<Message['parts']> {
  const open = parts.filter(isQuestion).filter((part) => part.status === 'pending');
  return parts.map((part) => {
    if (!isQuestion(part)) return part;
    const { group: _group, draft: _draft, ...base } = part;
    const index = open.indexOf(part);
    const grouped = open.length > 1 && index !== -1;
    const draft = grouped ? drafts[part.id] : undefined;
    const group = grouped
      ? {
          index,
          count: open.length,
          unanswered: open.filter((other) => other.id !== part.id && drafts[other.id] === undefined).length,
        }
      : undefined;
    if (sameGroup(group, part.group) && sameDraft(draft, part.draft)) return part;
    return { ...base, ...(group === undefined ? {} : { group }), ...(draft === undefined ? {} : { draft }) };
  });
}

/**
 * The messages with each open card of a group marked as one (`group`) and showing its saved answer (`draft`); every
 * other card without either. The same array back when nothing changes, so a re-render is not a new state.
 */
export function withQuestionGroups(messages: readonly Message[], drafts: QuestionDrafts): readonly Message[] {
  const out = messages.map((message) => {
    const parts = message.parts;
    // A lookup per message (./part-index.ts): this runs on every change of the controller's state.
    if (parts === undefined || !hasPartOfType(message, 'question')) return message;
    const next = groupedParts(parts, drafts);
    return next.every((part, index) => part === parts[index]) ? message : { ...message, parts: next };
  });
  return out.every((message, index) => message === messages[index]) ? messages : out;
}
