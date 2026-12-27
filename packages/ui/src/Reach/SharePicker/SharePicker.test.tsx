import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t, type CopyText } from '../../../../../src/copy/index.ts';
import { SharePicker } from './SharePicker.tsx';

afterEach(cleanup);

const c = (text: string): CopyText => text as CopyText;

describe('SharePicker', () => {
  it('the preview, then each group of destinations under its heading; choosing one calls it', async () => {
    const onChat = vi.fn();
    render(
      <SharePicker
        label={c('Share to')}
        preview={{ text: 'The 8:15 leaves at 8:05.' }}
        groups={[
          {
            id: 'new',
            label: c('Start something new'),
            destinations: [{ id: 'chat', icon: 'newChat', title: c('New chat'), onSelect: onChat }],
          },
          { id: 'recent', label: c('Send to a conversation'), destinations: [], empty: c('No recent conversations') },
        ]}
      />,
    );
    const picker = screen.getByRole('region', { name: 'Share to' });
    expect(within(picker).getByText('The 8:15 leaves at 8:05.')).toBeInTheDocument();
    const list = screen.getByRole('list', { name: 'Start something new' });
    await userEvent.click(within(list).getByRole('button', { name: 'New chat' }));
    expect(onChat).toHaveBeenCalledOnce();
    expect(screen.getByText('No recent conversations')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: t('ui.reach.share.preview') })).toBeInTheDocument();
  });

  it('while one destination is pending the others wait', () => {
    render(
      <SharePicker
        label={c('Share to')}
        preview={{}}
        groups={[
          {
            id: 'new',
            label: c('Start something new'),
            destinations: [
              { id: 'chat', icon: 'newChat', title: c('New chat'), onSelect: vi.fn(), pending: true },
              { id: 'doc', icon: 'document', title: c('New document'), onSelect: vi.fn() },
            ],
          },
        ]}
      />,
    );
    expect(screen.getByRole('region', { name: 'Share to' })).toHaveAttribute('aria-busy', 'true');
    expect(screen.getByRole('button', { name: 'New document' })).toBeDisabled();
  });
});
