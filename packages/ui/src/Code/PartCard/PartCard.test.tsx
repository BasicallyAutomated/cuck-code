import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import { PartCard, PartCardHeader } from './PartCard.tsx';

afterEach(cleanup);

const kind = t('ui.code.parts.kind.file_edit');
const PATH = 'src/math.ts';

describe('PartCard', () => {
  it('is a group named by its kind and subject, with the status in words, its facts, body and actions', async () => {
    const open = vi.fn();
    render(
      <PartCard
        icon="diff"
        kind={kind}
        subject={PATH}
        mono
        status={{ tone: 'success', label: t('ui.code.parts.fileEdit.status.applied') }}
        meta={[{ id: 'action', label: t('ui.code.parts.fileEdit.action.modify') }]}
        actions={[{ id: 'review', label: t('ui.code.parts.fileEdit.review'), onSelect: open }]}
      >
        <p>body</p>
      </PartCard>,
    );
    const name = t('ui.code.parts.cardName', { kind, subject: PATH });
    const card = screen.getByRole('group', { name });
    expect(within(card).getByText(t('ui.code.parts.fileEdit.status.applied'))).toBeInTheDocument();
    expect(within(card).getByText(t('ui.code.parts.fileEdit.action.modify'))).toBeInTheDocument();
    expect(within(card).getByText('body')).toBeInTheDocument();
    // The ActionBar is named after the card, so its buttons say what they act on.
    const bar = within(card).getByRole('group', { name: t('ui.code.parts.actions', { name }) });
    await userEvent.setup().click(within(bar).getByRole('button', { name: t('ui.code.parts.fileEdit.review') }));
    expect(open).toHaveBeenCalledOnce();
    expect(card).toHaveAttribute('data-emphasis', 'default');
  });

  it('without a subject is named by its kind alone, and has no action bar without actions', () => {
    render(<PartCard icon="plan" kind={t('ui.code.parts.kind.plan')} />);
    const card = screen.getByRole('group', { name: t('ui.code.parts.kind.plan') });
    expect(within(card).queryByRole('button')).toBeNull();
  });

  it('marks a card that waits for the user, in words as well as the edge', () => {
    render(
      <PartCard
        icon="permissionAsk"
        kind={t('ui.code.parts.kind.permission_request')}
        status={{ tone: 'accent', label: t('ui.code.parts.permission.status.pending') }}
        emphasis="attention"
      />,
    );
    const card = screen.getByRole('group', { name: t('ui.code.parts.kind.permission_request') });
    expect(card).toHaveAttribute('data-emphasis', 'attention');
    expect(within(card).getByText(t('ui.code.parts.permission.status.pending'))).toBeInTheDocument();
  });

  it('draws a status with progress as a bar under the head, named by the status', () => {
    render(
      <PartCard
        icon="test"
        kind={t('ui.code.parts.kind.test_run')}
        status={{ tone: 'accent', label: t('ui.code.parts.testRun.status.running'), progress: 0.5 }}
      />,
    );
    expect(screen.getByRole('progressbar', { name: t('ui.code.parts.testRun.status.running') })).toBeInTheDocument();
  });
});

describe('PartCardHeader', () => {
  it('shows the kind, the subject and the status word', () => {
    render(
      <PartCardHeader
        icon="terminal"
        kind={t('ui.code.parts.kind.command')}
        subject="pnpm test"
        mono
        status={{ tone: 'accent', label: t('ui.code.parts.command.status.running') }}
      />,
    );
    expect(screen.getByText(t('ui.code.parts.kind.command'))).toBeInTheDocument();
    expect(screen.getByText('pnpm test')).toBeInTheDocument();
    expect(screen.getByText(t('ui.code.parts.command.status.running'))).toBeInTheDocument();
  });
});
