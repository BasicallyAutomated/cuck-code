import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { PlanTodo } from '../../../../../src/api/contract/index.ts';
import { t } from '../../../../../src/copy/index.ts';
import { TodoList } from './TodoList.tsx';

afterEach(cleanup);

const TODOS: readonly PlanTodo[] = [
  { id: 'a', content: 'Read the failing test', status: 'completed' },
  { id: 'b', content: 'Fix the bug in add', status: 'in_progress' },
  { id: 'c', content: 'Run the tests', status: 'pending' },
];

describe('TodoList', () => {
  it('lists the to-dos in order, named, with the one in progress as the current step', () => {
    render(<TodoList label={t('ui.code.parts.plan.list')} todos={TODOS} />);
    const list = screen.getByRole('list', { name: t('ui.code.parts.plan.list') });
    const items = within(list).getAllByRole('listitem');
    expect(items.map((item) => item.textContent)).toEqual([
      expect.stringContaining('Read the failing test'),
      expect.stringContaining('Fix the bug in add'),
      expect.stringContaining('Run the tests'),
    ]);
    expect(items[1]).toHaveAttribute('aria-current', 'step');
    expect(items[0]).not.toHaveAttribute('aria-current');
    expect(items[2]).not.toHaveAttribute('aria-current');
  });

  it('says each status in words (StepList statuses: done, in progress, not started)', () => {
    render(<TodoList label={t('ui.code.parts.plan.list')} todos={TODOS} />);
    expect(screen.getByText(t('ui.steps.status.done'), { exact: false })).toBeInTheDocument();
    expect(screen.getByText(t('ui.steps.status.running'), { exact: false })).toBeInTheDocument();
    expect(screen.getByText(t('ui.steps.status.pending'), { exact: false })).toBeInTheDocument();
  });
});
