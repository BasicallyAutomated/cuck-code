import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import type { ModerationQueueItem } from '../../types.ts';
import { ModerationQueue } from './ModerationQueue.tsx';

afterEach(cleanup);

const NOW = Date.parse('2026-10-01T12:00:00Z');
const at = (hours: number): string => new Date(NOW + hours * 3_600_000).toISOString();

const ROWS: readonly ModerationQueueItem[] = [
  {
    id: 'c1',
    title: 'Message in #general',
    kind: t('gallery.moderation.samples.message'),
    subject: 'Rook Vance',
    reasons: t('gallery.moderation.samples.harassment'),
    reportCount: 3,
    severity: 'high',
    status: { id: 'open', label: t('gallery.moderation.samples.open') },
    reportedAt: at(-3),
    dueAt: at(5),
    closed: false,
  },
  {
    id: 'c2',
    title: 'Free credits generator',
    kind: t('gallery.moderation.reportStatusList.kinds.app'),
    reasons: t('gallery.moderation.samples.illegal'),
    reportCount: 2,
    severity: 'critical',
    status: { id: 'open', label: t('gallery.moderation.samples.open') },
    reportedAt: at(-2),
    dueAt: at(-1),
    closed: false,
  },
];

function Harness({ onOpen, onDismiss }: { readonly onOpen: () => void; readonly onDismiss: () => void }) {
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  return (
    <ModerationQueue
      label={t('gallery.moderation.moderationQueue.label')}
      rows={ROWS}
      now={NOW}
      filters={[]}
      onOpen={onOpen}
      selectedIds={selected}
      onSelectionChange={setSelected}
      bulkActions={[{ id: 'dismiss', label: t('gallery.moderation.moderationQueue.dismiss'), onSelect: onDismiss }]}
      empty={{ title: t('gallery.moderation.moderationQueue.emptyTitle') }}
    />
  );
}

describe('ModerationQueue', () => {
  it('rows sorted by deadline (overdue first), each title opens its case', async () => {
    const open = vi.fn();
    render(<Harness onOpen={open} onDismiss={vi.fn()} />);
    const table = screen.getByRole('table', { name: t('gallery.moderation.moderationQueue.label') });
    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows[0]).toHaveTextContent('Free credits generator');
    expect(rows[0]).toHaveTextContent(t('ui.moderation.severity.critical'));
    await userEvent.click(
      screen.getByRole('button', { name: t('ui.moderation.queue.open', { title: 'Message in #general' }) }),
    );
    expect(open).toHaveBeenCalledWith(ROWS[0]);
  });

  it('selecting rows shows the count and the bulk actions', async () => {
    const dismiss = vi.fn();
    render(<Harness onOpen={vi.fn()} onDismiss={dismiss} />);
    expect(screen.queryByRole('group', { name: t('ui.moderation.queue.bulk') })).toBeNull();
    await userEvent.click(
      screen.getByRole('checkbox', { name: t('ui.moderation.queue.select', { title: 'Message in #general' }) }),
    );
    expect(screen.getByText(t('ui.moderation.queue.selected.one', { count: '1' }))).toBeInTheDocument();
    await userEvent.click(
      within(screen.getByRole('group', { name: t('ui.moderation.queue.bulk') })).getByRole('button', {
        name: t('gallery.moderation.moderationQueue.dismiss'),
      }),
    );
    expect(dismiss).toHaveBeenCalledOnce();
  });

  it('no cases: the empty state', () => {
    render(
      <ModerationQueue
        label={t('gallery.moderation.moderationQueue.label')}
        rows={[]}
        filters={[]}
        onOpen={vi.fn()}
        empty={{ title: t('gallery.moderation.moderationQueue.emptyTitle') }}
      />,
    );
    expect(screen.getByText(t('gallery.moderation.moderationQueue.emptyTitle'))).toBeInTheDocument();
  });
});
