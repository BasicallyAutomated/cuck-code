import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CopyText } from '../../../../../src/copy/index.ts';
import { InviteList } from './InviteList.tsx';

afterEach(cleanup);

/** Test data stands in for catalog text. */
const c = (text: string): CopyText => text as CopyText;

describe('InviteList', () => {
  it('lists invitations with their status and per-row actions', () => {
    render(
      <InviteList
        label={c('Invitations')}
        invites={[{ id: 'i', title: 'dana@x.example', detail: c('Member'), status: { id: 's', label: c('Pending') } }]}
        actions={() => [{ id: 'revoke', label: c('Revoke'), onSelect: vi.fn() }]}
      />,
    );
    const item = within(screen.getByRole('list', { name: 'Invitations' })).getByRole('listitem');
    expect(item).toHaveTextContent('dana@x.example');
    expect(item).toHaveTextContent('Pending');
    expect(within(item).getByRole('button', { name: 'Revoke' })).toBeInTheDocument();
  });

  it('shows the empty state when there are none', () => {
    render(<InviteList label={c('Invitations')} invites={[]} empty={{ title: c('Nothing pending') }} />);
    expect(screen.getByText('Nothing pending')).toBeInTheDocument();
  });
});
