/**
 * Question cards as the page reads them. `ask_user` saved its card as a bare `{ type: 'question', id }` (until
 * 2026-11-26), and the page's message schema needs the whole card, so ONE such card made the whole conversation fail
 * to load ("An unexpected error occurred", apphost: the website session after a restart). Here, on the way out:
 *
 *  - a stub card is filled from its own `ask_user` call in the same reply (the n-th stub from the n-th call): the
 *    question, its options, free text allowed;
 *  - a card still `pending` with a later message from the person is `answered` by it (the person answers by typing,
 *    and the turn resumed): the option whose label is that text, else the text itself.
 *
 * Nothing is written back here; a card already complete and not answered later is returned unchanged. A card the
 * person answered while its reply still ran (a steer: one long Claude Code reply, 2026-12-04) was written back
 * answered when the steer landed (./steers.ts), so it reads answered here too and is never offered again.
 */
import type { RuntimeEvent } from '@cuckcode/agent-runtime';
import { answerFor, parseAnswersMessage, type Message, type MessagePart } from '../../../src/api/contract/index.ts';

type QuestionPart = Extract<MessagePart, { type: 'question' }>;

interface Asked {
  readonly question: string;
  readonly options: readonly string[];
}

function askedIn(message: Message): Asked[] {
  const out: Asked[] = [];
  for (const part of message.parts ?? []) {
    if (part.type !== 'tool_call' || part.name !== 'ask_user') continue;
    try {
      const input = JSON.parse(part.input) as { question?: unknown; options?: unknown };
      out.push({
        question: typeof input.question === 'string' ? input.question : '',
        options: Array.isArray(input.options) ? input.options.filter((o): o is string => typeof o === 'string') : [],
      });
    } catch {
      out.push({ question: '', options: [] });
    }
  }
  return out;
}

const optionId = (index: number): string => `o${String(index + 1)}`;

function completed(part: Partial<QuestionPart> & { readonly id: string }, asked: Asked | undefined): QuestionPart {
  const options =
    part.options ??
    (asked?.options ?? []).map((label, index) => ({
      id: optionId(index),
      label,
      description: null,
      recommended: false,
    }));
  return {
    type: 'question',
    id: part.id,
    question: part.question ?? asked?.question ?? '',
    options,
    multiple: part.multiple ?? false,
    allowText: part.allowText ?? true,
    askedBy: part.askedBy ?? null,
    status: part.status ?? 'pending',
    answer: part.answer ?? null,
  };
}

function answeredBy(part: QuestionPart, reply: string): QuestionPart {
  const text = reply.trim();
  const label = (wanted: string) =>
    part.options.find((option) => option.label.trim().toLowerCase() === wanted.trim().toLowerCase());
  const picked = label(text);
  // Several choices come back as their labels joined with ", " (a multiple-choice card's answer).
  const several = part.multiple ? text.split(', ').map(label) : [];
  const ids = several.flatMap((option) => (option === undefined ? [] : [option.id]));
  const all = several.length > 1 && ids.length === several.length ? ids : null;
  return {
    ...part,
    status: 'answered',
    answer:
      picked !== undefined
        ? { optionIds: [picked.id], text: null }
        : all !== null
          ? { optionIds: all, text: null }
          : { optionIds: [], text },
  };
}

/** The messages with every question card complete, and answered where the person replied after it. */
export function withCompleteQuestions(messages: readonly Message[]): Message[] {
  return messages.map((message, index) => {
    const parts = message.parts;
    if (!parts?.some((part) => part.type === 'question')) return message;
    const asked = askedIn(message);
    const nextFromPerson = messages.slice(index + 1).find((later) => later.role === 'user');
    let nth = 0;
    const whole = parts.map((part): MessagePart => {
      if (part.type !== 'question') return part;
      const card = completed(part, asked[nth]);
      nth += 1;
      return card;
    });
    if (nextFromPerson === undefined) return { ...message, parts: whole };
    const open = whole.filter((part): part is QuestionPart => part.type === 'question' && part.status === 'pending');
    const answered = new Map(answeredByMessage(open, nextFromPerson.content).map((part) => [part.id, part]));
    const out = whole.map((part): MessagePart => (part.type === 'question' ? (answered.get(part.id) ?? part) : part));
    return { ...message, parts: out };
  });
}

/**
 * A reply's open cards answered by ONE message of the person's: questions asked together each take their own answer
 * from it (../../../src/api/contract/question-answers.ts); a reply in the person's own words answers every open card.
 * Also how a message sent while the reply still runs (a steer, ./steers.ts) answers them.
 */
export function answeredByMessage(open: readonly QuestionPart[], text: string): QuestionPart[] {
  const together = parseAnswersMessage(text);
  return open.map((part, index) => answeredBy(part, answerFor(part.question, index, open.length, together) ?? text));
}

/** A reply's question cards still `pending`, each in its newest form, in the order first shown (from its events). */
export function openQuestionsIn(events: readonly RuntimeEvent[]): QuestionPart[] {
  const cards = new Map<string, QuestionPart>();
  for (const event of events) {
    if (event.type !== 'part') continue;
    const part = event.part as unknown as MessagePart;
    if (part.type === 'question') cards.set(part.id, part);
  }
  return [...cards.values()].filter((part) => part.status === 'pending');
}
