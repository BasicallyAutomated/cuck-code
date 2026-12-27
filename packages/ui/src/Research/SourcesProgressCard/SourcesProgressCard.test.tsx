import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import type { ResearchSourceItem } from '../../types.ts';
import { SourcesProgressCard } from './SourcesProgressCard.tsx';

afterEach(cleanup);

const SOURCES: ResearchSourceItem[] = [
  { id: 's1', title: 'AWS pricing', url: 'https://aws.amazon.com/pricing/', status: 'read' },
  { id: 's2', title: 'Azure pricing', url: 'https://azure.microsoft.com/pricing/', status: 'reading' },
  { id: 's3', title: 'GCP pricing', url: 'https://cloud.google.com/pricing', status: 'queued' },
];

describe('SourcesProgressCard', () => {
  it('says the step, how many sources are read of the plan, each source’s state, and stops', async () => {
    const user = userEvent.setup();
    const onStop = vi.fn();
    render(
      <SourcesProgressCard
        title="EU cloud pricing"
        step="Reading pricing pages"
        status="running"
        sources={SOURCES}
        sourcesPlanned={12}
        onStop={onStop}
      />,
    );
    expect(screen.getByRole('group', { name: /EU cloud pricing/ })).toHaveAttribute('data-status', 'running');
    expect(screen.getByText('Reading pricing pages')).toBeInTheDocument();
    expect(screen.getByRole('progressbar')).toHaveAttribute(
      'aria-valuetext',
      t('ui.approval.sources.readOf', { read: 1, planned: 12 }),
    );
    expect(screen.getByRole('link', { name: /AWS pricing/ })).toHaveAttribute(
      'href',
      'https://aws.amazon.com/pricing/',
    );
    expect(screen.getByText(t('ui.approval.sources.status.reading'))).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: t('ui.approval.sources.stop') }));
    expect(onStop).toHaveBeenCalledOnce();
  });

  it('has no Stop once finished', () => {
    render(
      <SourcesProgressCard title="EU cloud pricing" step="" status="done" sources={SOURCES} sourcesPlanned={null} />,
    );
    expect(screen.getByText(t('ui.approval.sources.run.done'))).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: t('ui.approval.sources.stop') })).toBeNull();
  });
});
