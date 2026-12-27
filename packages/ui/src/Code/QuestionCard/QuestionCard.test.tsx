/**
 * QuestionCard: the agent's question is drawn as a card in the chat with its choices and an answer box, Send sends an
 * `answer` action, and an answered card shows the answer and no form. Negative control: before this card existed,
 * AgentPartView drew nothing for a `question` part (2026-11-28: a question showed only as text).
 */
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { MessagePart } from '../../../../../src/api/contract/index.ts';
import { t } from '../../../../../src/copy/index.ts';
import { AgentPartsProvider, AgentPartView } from '../AgentPartView/AgentPartView.tsx';
import { QuestionCard } from './QuestionCard.tsx';

afterEach(cleanup);

type QuestionPart = Extract<MessagePart, { type: 'question' }>;

function question(over: Partial<QuestionPart> = {}): QuestionPart {
  return {
    type: 'question',
    id: 'q1',
    question: 'Which renderer should the minimap use?',
    options: [
      { id: 'o1', label: 'Canvas 2D', description: 'Cheap, already loaded', recommended: true },
      { id: 'o2', label: 'three.js overlay', description: null, recommended: false },
    ],
    multiple: false,
    allowText: true,
    askedBy: null,
    status: 'pending',
    answer: null,
    ...over,
  };
}

const send = t('ui.code.parts.question.send');

describe('QuestionCard', () => {
  it('shows the question with its choices, the recommended one picked, and sends the pick as an answer', async () => {
    const user = userEvent.setup();
    const onAction = vi.fn();
    render(<QuestionCard part={question()} onAction={onAction} />);
    expect(screen.getByText('Which renderer should the minimap use?')).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: /Canvas 2D/ })).toBeChecked();
    await user.click(screen.getByRole('radio', { name: /three.js overlay/ }));
    await user.click(screen.getByRole('button', { name: send }));
    expect(onAction).toHaveBeenCalledWith({ kind: 'answer', questionId: 'q1', optionIds: ['o2'] });
  });

  it('an answer in the person’s own words is sent as text instead of a choice', async () => {
    const user = userEvent.setup();
    const onAction = vi.fn();
    render(<QuestionCard part={question()} onAction={onAction} />);
    await user.type(screen.getByRole('textbox', { name: t('ui.code.parts.question.other') }), 'An SVG layer');
    await user.click(screen.getByRole('button', { name: send }));
    expect(onAction).toHaveBeenCalledWith({ kind: 'answer', questionId: 'q1', optionIds: [], text: 'An SVG layer' });
  });

  it('several choices when `multiple`', async () => {
    const user = userEvent.setup();
    const onAction = vi.fn();
    render(<QuestionCard part={question({ multiple: true })} onAction={onAction} />);
    await user.click(screen.getByRole('checkbox', { name: /three.js overlay/ }));
    await user.click(screen.getByRole('button', { name: send }));
    expect(onAction).toHaveBeenCalledWith({ kind: 'answer', questionId: 'q1', optionIds: ['o1', 'o2'] });
  });

  it('an answered card shows the answer and no form', () => {
    render(
      <QuestionCard
        part={question({ status: 'answered', answer: { optionIds: ['o1'], text: null } })}
        onAction={vi.fn()}
      />,
    );
    expect(screen.getByText(t('ui.code.parts.question.answer', { answer: 'Canvas 2D' }))).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: send })).toBeNull();
  });

  it('the chat draws a question part with this card (it drew nothing before)', () => {
    render(
      <AgentPartsProvider value={{ onAction: vi.fn() }}>
        <AgentPartView part={question()} />
      </AgentPartsProvider>,
    );
    const card = screen.getByRole('group', { name: t('ui.code.parts.kind.question') });
    expect(within(card).getByRole('button', { name: send })).toBeInTheDocument();
  });
});

describe('QuestionCard in a group of questions asked together', () => {
  it('saves until the last one, which sends them all; a saved card shows its answer and can change it', async () => {
    const user = userEvent.setup();
    const onAction = vi.fn();
    const { rerender } = render(
      <QuestionCard part={question({ group: { index: 0, count: 2, unanswered: 1 } })} onAction={onAction} />,
    );
    expect(screen.getByRole('button', { name: t('ui.code.parts.question.save') })).toBeVisible();
    expect(screen.queryByRole('button', { name: send })).toBeNull();
    await user.click(screen.getByRole('button', { name: t('ui.code.parts.question.save') }));
    expect(onAction).toHaveBeenCalledWith({ kind: 'answer', questionId: 'q1', optionIds: ['o1'] });
    rerender(
      <QuestionCard
        part={question({ group: { index: 0, count: 2, unanswered: 1 }, draft: { optionIds: ['o1'], text: null } })}
        onAction={onAction}
      />,
    );
    expect(screen.getByText(t('ui.code.parts.question.saved', { answer: 'Canvas 2D' }))).toBeVisible();
    await user.click(screen.getByRole('button', { name: t('ui.code.parts.question.change') }));
    expect(screen.getByRole('button', { name: t('ui.code.parts.question.save') })).toBeVisible();
    cleanup();
    render(
      <QuestionCard part={question({ id: 'q2', group: { index: 1, count: 2, unanswered: 0 } })} onAction={onAction} />,
    );
    expect(screen.getByRole('button', { name: t('ui.code.parts.question.sendAll') })).toBeVisible();
  });
});
