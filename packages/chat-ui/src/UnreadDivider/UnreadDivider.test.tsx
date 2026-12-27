import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { LOCALE, t } from '../../../../src/copy/index.ts';
import { UnreadDivider } from './UnreadDivider.tsx';

afterEach(cleanup);

describe('UnreadDivider', () => {
  it('says "New messages" without a count', () => {
    render(<UnreadDivider />);
    expect(screen.getByRole('separator', { name: t('ui.chat.unread.label') })).toBeInTheDocument();
  });

  it('counts with the catalog plural forms', () => {
    const { rerender } = render(<UnreadDivider count={1} />);
    expect(screen.getByRole('separator', { name: t('ui.chat.unread.count.one', { count: '1' }) })).toBeInTheDocument();
    rerender(<UnreadDivider count={1200} />);
    expect(
      screen.getByRole('separator', {
        name: t('ui.chat.unread.count.other', { count: new Intl.NumberFormat(LOCALE).format(1200) }),
      }),
    ).toBeInTheDocument();
  });
});
