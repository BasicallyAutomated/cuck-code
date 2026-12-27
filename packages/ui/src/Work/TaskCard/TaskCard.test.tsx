import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { CopyText } from '../../../../../src/copy/index.ts';
import { TaskCard } from './TaskCard.tsx';

afterEach(cleanup);

/** Test data stands in for catalog text. */
const c = (text: string): CopyText => text as CopyText;

describe('TaskCard', () => {
  it('shows the key, title, badges, facts, assignee and live progress', () => {
    render(
      <TaskCard
        itemKey="WEB-3"
        title="Draft the release notes"
        badges={[{ id: 'p', label: c('High'), tone: 'warning' }]}
        meta={[{ id: 'due', icon: 'calendar', label: c('Due Oct 3') }]}
        assignee={{ label: c('Delegated to Scribe'), icon: 'agent' }}
        progress={{ label: c('Progress'), value: 0.5 }}
      />,
    );
    expect(screen.getByText('WEB-3')).toBeInTheDocument();
    expect(screen.getByText('Draft the release notes')).toBeInTheDocument();
    expect(screen.getByText('High')).toBeInTheDocument();
    expect(screen.getByText('Due Oct 3')).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'Delegated to Scribe' })).toBeInTheDocument();
    expect(screen.getByRole('progressbar', { name: 'Progress' })).toHaveAttribute('aria-valuenow', '50');
  });

  it('draws no progress or assignee when there are none', () => {
    render(<TaskCard title="Plain" assignee={null} progress={null} />);
    expect(screen.queryByRole('progressbar')).toBeNull();
    expect(screen.queryByRole('img')).toBeNull();
  });
});
