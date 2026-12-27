import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import { StepList } from './StepList.tsx';

afterEach(cleanup);

describe('StepList', () => {
  it('is a named ordered list; every status is in words; the running step is current', () => {
    render(
      <StepList
        label={t('gallery.agents.sample.steps')}
        steps={[
          { id: 'a', title: 'Plan', status: 'done', time: '2026-10-14T08:05:00Z' },
          { id: 'b', title: 'Read', status: 'running' },
          { id: 'c', title: 'Fetch', status: 'failed' },
          { id: 'd', title: 'Write', status: 'pending' },
          { id: 'e', title: 'Check', status: 'skipped' },
        ]}
      />,
    );
    const list = screen.getByRole('list', { name: t('gallery.agents.sample.steps') });
    expect(list.tagName).toBe('OL');
    const items = screen.getAllByRole('listitem');
    expect(items[1]).toHaveAttribute('aria-current', 'step');
    expect(items[0]).not.toHaveAttribute('aria-current');
    for (const status of ['done', 'running', 'failed', 'pending', 'skipped'] as const) {
      expect(screen.getByText(t(`ui.steps.status.${status}`), { exact: false })).toBeInTheDocument();
    }
  });
});
