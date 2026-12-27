import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import { BlockedPeopleList } from './BlockedPeopleList.tsx';

afterEach(cleanup);

describe('BlockedPeopleList', () => {
  it('Unblock per person, described by the name; pending shows it busy', async () => {
    const unblock = vi.fn();
    render(
      <BlockedPeopleList
        label={t('gallery.moderation.blockedPeopleList.label')}
        empty={t('gallery.moderation.blockedPeopleList.empty')}
        onUnblock={unblock}
        people={[
          { id: 'p1', name: 'Rook Vance', initials: 'RV', blockedAt: '2026-09-30T10:00:00Z' },
          { id: 'p2', name: 'Dmitri Petrov', initials: 'DP', blockedAt: '2026-09-20T10:00:00Z', pending: true },
        ]}
      />,
    );
    const buttons = screen.getAllByRole('button', { name: t('ui.moderation.unblock') });
    expect(buttons[0]).toHaveAccessibleDescription('Rook Vance');
    await userEvent.click(buttons[0] as HTMLElement);
    expect(unblock).toHaveBeenCalledWith('p1');
    expect(buttons[1]).toHaveAttribute('aria-busy', 'true');
  });

  it('nobody blocked: the empty line', () => {
    render(
      <BlockedPeopleList
        label={t('gallery.moderation.blockedPeopleList.label')}
        empty={t('gallery.moderation.blockedPeopleList.empty')}
        onUnblock={vi.fn()}
        people={[]}
      />,
    );
    expect(screen.getByText(t('gallery.moderation.blockedPeopleList.empty'))).toBeInTheDocument();
  });
});
