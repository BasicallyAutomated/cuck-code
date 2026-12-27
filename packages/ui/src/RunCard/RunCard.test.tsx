import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import { RunCard } from './RunCard.tsx';

afterEach(cleanup);

const AT = '2026-10-14T08:05:00Z';

describe('RunCard', () => {
  it('shows a running run with its progress and current step', () => {
    render(<RunCard title="Brief" status="running" progress={0.55} currentStep="Read sources" createdAt={AT} />);
    expect(screen.getByRole('heading', { name: 'Brief' })).toBeInTheDocument();
    expect(screen.getByRole('progressbar', { name: t('ui.run.status.running') })).toHaveAttribute(
      'aria-valuenow',
      '55',
    );
    expect(screen.getByText(t('ui.run.step', { step: 'Read sources' }))).toBeInTheDocument();
  });

  it('shows a queued run with an indeterminate bar', () => {
    render(<RunCard title="Digest" status="queued" progress={0} createdAt={AT} />);
    expect(screen.getByRole('progressbar', { name: t('ui.run.status.queued') })).not.toHaveAttribute('aria-valuenow');
  });

  it('shows the summary of a finished run, without a bar, and its actions', async () => {
    const open = vi.fn();
    render(
      <RunCard
        title="Tickets"
        status="succeeded"
        progress={1}
        createdAt={AT}
        finishedAt="2026-10-14T08:21:00Z"
        summary={t('gallery.agents.sample.run2Summary')}
        actionsLabel={t('gallery.agents.sample.actionsFor', { name: 'Tickets' })}
        actions={[{ id: 'open', label: t('gallery.agents.sample.openResult'), onSelect: open }]}
      />,
    );
    expect(screen.queryByRole('progressbar')).toBeNull();
    expect(screen.getByText(t('ui.run.status.succeeded'))).toBeInTheDocument();
    expect(screen.getByText(t('gallery.agents.sample.run2Summary'))).toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole('button', { name: t('gallery.agents.sample.openResult') }));
    expect(open).toHaveBeenCalledOnce();
  });

  it('says why a run failed', () => {
    render(
      <RunCard
        title="Migrate"
        status="failed"
        progress={0.3}
        createdAt={AT}
        error={t('gallery.agents.sample.run3Error')}
      />,
    );
    expect(screen.getByText(t('ui.run.status.failed'))).toBeInTheDocument();
    expect(screen.getByText(t('gallery.agents.sample.run3Error'))).toBeInTheDocument();
  });
});
