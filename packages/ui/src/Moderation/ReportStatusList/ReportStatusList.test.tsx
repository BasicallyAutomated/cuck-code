import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import { ReportStatusList } from './ReportStatusList.tsx';

afterEach(cleanup);

describe('ReportStatusList', () => {
  it('a row per report: what, its status, its facts and the outcome once closed', () => {
    render(
      <ReportStatusList
        label={t('gallery.moderation.reportStatusList.label')}
        empty={t('gallery.moderation.reportStatusList.empty')}
        items={[
          {
            id: 'r1',
            title: 'Free credits generator',
            kind: t('gallery.moderation.reportStatusList.kinds.app'),
            reason: t('gallery.moderation.samples.illegal'),
            status: 'actioned',
            outcome: t('gallery.moderation.reportStatusList.outcomes.suspended'),
            reportedAt: '2026-09-30T10:00:00Z',
          },
        ]}
      />,
    );
    const list = screen.getByRole('list', { name: t('gallery.moderation.reportStatusList.label') });
    const [row] = within(list)
      .getAllByRole('listitem')
      .filter((item) => item.parentElement === list);
    expect(row).toHaveTextContent('Free credits generator');
    expect(row).toHaveTextContent(t('ui.moderation.reportStatus.actioned'));
    expect(row).toHaveTextContent(t('gallery.moderation.samples.illegal'));
    expect(row).toHaveTextContent(t('gallery.moderation.reportStatusList.outcomes.suspended'));
  });

  it('nothing reported: the empty line', () => {
    render(
      <ReportStatusList
        label={t('gallery.moderation.reportStatusList.label')}
        empty={t('gallery.moderation.reportStatusList.empty')}
        items={[]}
      />,
    );
    expect(screen.getByText(t('gallery.moderation.reportStatusList.empty'))).toBeInTheDocument();
  });
});
