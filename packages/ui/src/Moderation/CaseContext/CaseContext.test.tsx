import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import { CaseContext } from './CaseContext.tsx';

afterEach(cleanup);

describe('CaseContext', () => {
  it('an ordered list, oldest first, the reported message marked in words', () => {
    render(
      <CaseContext
        label={t('gallery.moderation.caseContext.label')}
        messages={[
          {
            id: 'a',
            author: 'Sam Rivera',
            initials: 'SR',
            text: 'Before',
            at: '2026-09-30T10:00:00Z',
            reported: false,
          },
          {
            id: 'b',
            author: 'Rook Vance',
            initials: 'RV',
            text: 'The one',
            at: '2026-09-30T10:01:00Z',
            reported: true,
          },
        ]}
      />,
    );
    const list = screen.getByRole('list', { name: t('gallery.moderation.caseContext.label') });
    expect(list.tagName).toBe('OL');
    const items = screen.getAllByRole('listitem');
    expect(items[0]).toHaveTextContent('Before');
    expect(items[1]).toHaveTextContent(t('ui.moderation.case.reportedBadge'));
    expect(items[0]).not.toHaveTextContent(t('ui.moderation.case.reportedBadge'));
  });

  it('no messages: the empty line', () => {
    render(<CaseContext label={t('gallery.moderation.caseContext.label')} messages={[]} />);
    expect(screen.getByText(t('ui.moderation.case.contextEmpty'))).toBeInTheDocument();
  });
});
