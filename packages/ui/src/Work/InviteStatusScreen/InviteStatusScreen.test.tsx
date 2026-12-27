import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t, type CopyText } from '../../../../../src/copy/index.ts';
import userEvent from '@testing-library/user-event';
import type { InviteStatusKind } from '../../types.ts';
import { InviteStatusScreen } from './InviteStatusScreen.tsx';
import { INVITE_STATUS_SPECS } from './specs.ts';

afterEach(cleanup);

/** Test data stands in for catalog text. */
const c = (text: string): CopyText => text as CopyText;

const INVITE = { orgName: 'Riverside Labs', inviterName: 'Robin Park', roleName: 'Guest' };

describe('InviteStatusScreen', () => {
  it('is the window’s main with its h1 focused', () => {
    render(<InviteStatusScreen status="pending" orgName="Riverside Labs" invite={INVITE} />);
    const heading = screen.getByRole('heading', {
      level: 1,
      name: t('ui.work.inviteStatus.pending.title', { org: 'Riverside Labs' }),
    });
    expect(screen.getByRole('main')).toBeInTheDocument();
    expect(heading).toHaveFocus();
    // The card's title sits under the h1.
    expect(screen.getByRole('heading', { level: 2, name: 'Riverside Labs' })).toBeInTheDocument();
  });

  it.each(Object.keys(INVITE_STATUS_SPECS) as InviteStatusKind[])('has words for %s', (status) => {
    render(<InviteStatusScreen status={status} orgName="Riverside Labs" presentation="inline" />);
    const spec = INVITE_STATUS_SPECS[status];
    expect(screen.getByRole('region', { name: spec.title('Riverside Labs') })).toBeInTheDocument();
    expect(screen.getByText(spec.description('Riverside Labs'))).toBeInTheDocument();
  });

  it('shows the notice and runs the actions; overrides the words', async () => {
    const onSwitch = vi.fn();
    render(
      <InviteStatusScreen
        status="wrongAccount"
        orgName="Riverside Labs"
        presentation="inline"
        headingLevel={3}
        title={c('Not for you')}
        invite={INVITE}
        notice={{ body: c('Signed in as robin@example.com') }}
        actions={[{ id: 'switch', label: c('Switch'), onSelect: onSwitch }]}
      />,
    );
    expect(screen.getByRole('heading', { level: 3, name: 'Not for you' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 4, name: 'Riverside Labs' })).toBeInTheDocument();
    expect(screen.getByText('Signed in as robin@example.com')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Switch' }));
    expect(onSwitch).toHaveBeenCalledOnce();
  });
});
