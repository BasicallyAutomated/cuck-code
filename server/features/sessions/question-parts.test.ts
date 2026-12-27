/**
 * A saved `ask_user` card that was only `{ type, id }` made the page refuse the whole conversation on reload
 * (apphost, 2026-11-26). ./question-parts.ts fills it from its own call and answers it from the person's next
 * message; the page's own message schema is the judge.
 */
import { describe, expect, it } from 'vitest';
import { answersMessage, parseAnswersMessage, type Message } from '../../../src/api/contract/index.ts';
import { messagePageSchema } from '../../../src/api/worker/http/chat.ts';
import { withCompleteQuestions } from './question-parts.ts';

const base = { conversationId: 'c1', status: 'complete', createdAt: '2026-11-26T04:00:00.000Z' } as const;
const asked: Message = {
  ...base,
  id: 'm1',
  role: 'assistant',
  content: 'Which organization?',
  position: 2,
  parts: [
    {
      type: 'tool_call',
      id: 'call-1',
      name: 'ask_user',
      input: JSON.stringify({ question: 'Which organization?', options: ['Basically Automated', 'Homelab Household'] }),
    },
    { type: 'question', id: 'q-1' } as never,
  ],
};
const reply = (content: string): Message => ({ ...base, id: 'm2', role: 'user', content, position: 3 });
const page = (data: readonly Message[]) => ({ data, prevCursor: null, nextCursor: null });

describe('withCompleteQuestions', () => {
  it('negative control: the bare card fails the page schema', () => {
    expect(messagePageSchema.safeParse(page([asked, reply('it goes to the Homelab Household')])).success).toBe(false);
  });

  it('fills the card from its ask_user call and answers it from the next message (free text)', () => {
    const out = withCompleteQuestions([asked, reply('it goes to the Homelab Household')]);
    expect(messagePageSchema.safeParse(page(out)).success).toBe(true);
    expect(out[0]?.parts?.[1]).toMatchObject({
      question: 'Which organization?',
      options: [{ label: 'Basically Automated' }, { label: 'Homelab Household' }],
      status: 'answered',
      answer: { optionIds: [], text: 'it goes to the Homelab Household' },
    });
  });

  it('an exact option label picks that option; with no later message the card stays pending', () => {
    const picked = withCompleteQuestions([asked, reply('Homelab Household')])[0]?.parts?.[1];
    expect(picked).toMatchObject({ status: 'answered', answer: { optionIds: ['o2'], text: null } });
    const pending = withCompleteQuestions([asked]);
    expect(messagePageSchema.safeParse(page(pending)).success).toBe(true);
    expect(pending[0]?.parts?.[1]).toMatchObject({ status: 'pending', answer: null });
  });
});

describe('questions asked together', () => {
  const card = (id: string, question: string, labels: readonly string[]) => ({
    type: 'question' as const,
    id,
    question,
    options: labels.map((label, index) => ({
      id: `${id}o${String(index)}`,
      label,
      description: null,
      recommended: false,
    })),
    multiple: false,
    allowText: true,
    askedBy: null,
    status: 'pending' as const,
    answer: null,
  });
  const two: Message = {
    ...base,
    id: 'm1',
    role: 'assistant',
    content: 'Two questions',
    position: 2,
    parts: [card('a', 'Which minimap?', ['Canvas 2D', 'three.js overlay']), card('b', 'Which branch?', ['main'])],
  };
  const answersOf = (messages: readonly Message[]) =>
    (messages[0]?.parts ?? []).flatMap((part) => (part.type === 'question' ? [part.answer] : []));

  it('each card takes its own answer from the one message that answers them all', () => {
    const together = answersMessage([
      { question: 'Which minimap?', words: 'three.js overlay' },
      { question: 'Which branch?', words: 'cc/minimap' },
    ]);
    expect(answersOf(withCompleteQuestions([two, reply(together)]))).toEqual([
      { optionIds: ['ao1'], text: null },
      { optionIds: [], text: 'cc/minimap' },
    ]);
  });

  it('a reply in the person’s own words answers every open card with it (as before)', () => {
    expect(answersOf(withCompleteQuestions([two, reply('canvas, and main')]))).toEqual([
      { optionIds: [], text: 'canvas, and main' },
      { optionIds: [], text: 'canvas, and main' },
    ]);
  });

  it('the message reads back what was written (round trip), and nothing from other words', () => {
    const answers = [
      { question: 'One\nwith a break?', words: 'yes,  please' },
      { question: 'Two?', words: 'no' },
    ];
    expect(parseAnswersMessage(answersMessage(answers))).toEqual([
      { question: 'One with a break?', words: 'yes, please' },
      { question: 'Two?', words: 'no' },
    ]);
    expect(parseAnswersMessage('1. Which?\nAnswer: this')).toEqual([]);
  });
});
