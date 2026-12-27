import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import type { ChangelogRelease } from '../../types.ts';
import { ChangelogEntry } from './ChangelogEntry.tsx';

afterEach(cleanup);

const RELEASE: ChangelogRelease = {
  version: '1.4.0',
  date: '2026-10-16',
  sections: [
    { title: 'New features', items: ['Themes you can pick.', 'A help center.'] },
    { title: 'Fixes and improvements', items: ['Faster start.'] },
  ],
};

describe('ChangelogEntry', () => {
  it('is an article named by its version, with the date and each section’s highlights', () => {
    render(<ChangelogEntry release={RELEASE} />);
    expect(screen.getByRole('article', { name: '1.4.0' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 3, name: '1.4.0' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 4, name: 'New features' })).toBeInTheDocument();
    expect(screen.getAllByRole('listitem')).toHaveLength(3);
    expect(document.querySelector('time')).toHaveAttribute('datetime', '2026-10-16');
    expect(screen.queryByText(t('ui.unreadDot.label'))).toBeNull();
  });

  it('wears the "New" dot while unread', () => {
    render(<ChangelogEntry release={RELEASE} unread headingLevel={2} />);
    expect(screen.getByRole('heading', { level: 2, name: '1.4.0' })).toBeInTheDocument();
    expect(screen.getByText(t('ui.unreadDot.label'))).toBeInTheDocument();
  });
});
