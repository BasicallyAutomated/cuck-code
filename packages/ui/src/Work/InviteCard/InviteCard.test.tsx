import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t, type CopyText } from '../../../../../src/copy/index.ts';
import userEvent from '@testing-library/user-event';
import { InviteCard } from './InviteCard.tsx';

afterEach(cleanup);

/** Test data stands in for catalog text. */
const c = (text: string): CopyText => text as CopyText;

describe('InviteCard', () => {
  it('says who invited whom as what, the project and the expiry', () => {
    render(
      <InviteCard
        orgName="Riverside Labs"
        inviterName="Robin Park"
        roleName="Guest"
        projectName="Customer onboarding"
        expiresAt="2026-10-07T09:00:00.000Z"
        email="jamie@riverside.example"
        status={{ id: 's', label: c('Pending'), tone: 'accent' }}
      />,
    );
    expect(screen.getByRole('heading', { level: 2, name: 'Riverside Labs' })).toBeInTheDocument();
    expect(
      screen.getByText(t('ui.work.inviteCard.invitedBy', { name: 'Robin Park', role: 'Guest' })),
    ).toBeInTheDocument();
    expect(screen.getByText(t('ui.work.inviteCard.project', { project: 'Customer onboarding' }))).toBeInTheDocument();
    expect(screen.getByText(/jamie@riverside\.example/)).toBeInTheDocument();
    expect(screen.getByText('Pending')).toBeInTheDocument();
    expect(screen.getByText(new RegExp(t('ui.work.inviteCard.expires')))).toBeInTheDocument();
  });

  it('runs its answers', async () => {
    const accept = vi.fn();
    render(
      <InviteCard
        orgName="Riverside Labs"
        inviterName="Robin Park"
        roleName="Guest"
        headingLevel={3}
        actions={[{ id: 'accept', label: c('Accept'), variant: 'primary', onSelect: accept }]}
      />,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Accept' }));
    expect(accept).toHaveBeenCalledOnce();
  });
});
