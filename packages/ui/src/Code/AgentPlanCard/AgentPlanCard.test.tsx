import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { PlanPart } from '../../../../../src/api/contract/index.ts';
import { t } from '../../../../../src/copy/index.ts';
import { AgentPlanCard } from './AgentPlanCard.tsx';

afterEach(cleanup);

/** The status word in the card's head (the to-dos say their own statuses in the list). */
const statusOf = (card: HTMLElement): string | null =>
  card.querySelector('[data-ui="part-card-header"] [data-ui="status"]')?.textContent ?? null;

const plan = (statuses: readonly PlanPart['todos'][number]['status'][]): PlanPart => ({
  type: 'plan',
  id: 'plan-1',
  todos: statuses.map((status, index) => ({ id: `t${String(index)}`, content: `Step ${String(index + 1)}`, status })),
});

describe('AgentPlanCard', () => {
  it('says how many to-dos are done and lists them', () => {
    render(<AgentPlanCard part={plan(['completed', 'in_progress', 'pending'])} />);
    const card = screen.getByRole('group', { name: t('ui.code.parts.kind.plan') });
    expect(statusOf(card)).toBe(t('ui.code.parts.plan.progress', { done: '1', total: '3' }));
    const list = within(card).getByRole('list', { name: t('ui.code.parts.plan.list') });
    expect(within(list).getAllByRole('listitem')).toHaveLength(3);
    // A plan has no actions, with or without an action sink.
    expect(within(card).queryByRole('button')).toBeNull();
  });

  it('says Done once every to-do is', () => {
    render(<AgentPlanCard part={plan(['completed', 'completed'])} onAction={() => undefined} />);
    const card = screen.getByRole('group', { name: t('ui.code.parts.kind.plan') });
    expect(statusOf(card)).toBe(t('ui.code.parts.plan.complete'));
    expect(within(card).queryByRole('button')).toBeNull();
  });

  it('shows an empty plan without a list', () => {
    render(<AgentPlanCard part={plan([])} />);
    expect(screen.queryByRole('list')).toBeNull();
    expect(statusOf(screen.getByRole('group'))).toBe(t('ui.code.parts.plan.progress', { done: '0', total: '0' }));
  });
});
