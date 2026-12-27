import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import { ModerationCaseView } from './ModerationCaseView.tsx';

afterEach(cleanup);

describe('ModerationCaseView', () => {
  it('the case: its head, the reported content, the context, the reports and both histories; actions act', async () => {
    const dismiss = vi.fn();
    render(
      <ModerationCaseView
        kind={t('gallery.moderation.samples.message')}
        title="Message in #general"
        severity="high"
        status={{ id: 'open', label: t('gallery.moderation.samples.open') }}
        properties={[
          { id: 'subject', term: t('gallery.moderation.moderationCaseView.subject'), details: 'Rook Vance' },
        ]}
        excerpt="The reported words"
        context={[
          {
            id: 'b',
            author: 'Rook Vance',
            initials: 'RV',
            text: 'The reported words',
            at: '2026-09-30T10:01:00Z',
            reported: true,
          },
        ]}
        reports={[
          {
            id: 'r1',
            reporter: 'Sam Rivera',
            initials: 'SR',
            reason: t('gallery.moderation.samples.harassment'),
            details: 'Aimed at the team.',
            at: '2026-09-30T10:05:00Z',
            record: t('gallery.moderation.moderationCaseView.record'),
          },
        ]}
        actionsTaken={[]}
        history={[]}
        actions={[{ id: 'dismiss', label: t('gallery.moderation.moderationCaseView.dismiss'), onSelect: dismiss }]}
      />,
    );
    expect(screen.getByRole('heading', { level: 2, name: 'Message in #general' })).toBeInTheDocument();
    expect(screen.getByText(t('ui.moderation.severity.high'))).toBeInTheDocument();
    for (const section of ['reported', 'context', 'reports', 'actionsTaken', 'history'] as const) {
      expect(
        screen.getByRole('heading', { level: 3, name: new RegExp(t(`ui.moderation.case.${section}`)) }),
      ).toBeInTheDocument();
    }
    expect(screen.getByText('Aimed at the team.')).toBeInTheDocument();
    expect(screen.getByText(t('gallery.moderation.moderationCaseView.record'))).toBeInTheDocument();
    expect(screen.getByText(t('ui.moderation.case.actionsNone'))).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: t('gallery.moderation.moderationCaseView.dismiss') }));
    expect(dismiss).toHaveBeenCalledOnce();
  });

  it('without an excerpt or context, those sections are left out', () => {
    render(
      <ModerationCaseView
        kind={t('gallery.moderation.reportStatusList.kinds.person')}
        title="Casey Lindqvist"
        severity="medium"
        status={{ id: 'open', label: t('gallery.moderation.samples.open') }}
        properties={[]}
        reports={[]}
        actionsTaken={[]}
        history={[]}
      />,
    );
    expect(screen.queryByRole('heading', { name: t('ui.moderation.case.reported') })).toBeNull();
    expect(screen.queryByRole('heading', { name: t('ui.moderation.case.context') })).toBeNull();
  });
});
