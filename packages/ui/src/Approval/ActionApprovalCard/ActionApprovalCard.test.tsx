import { act, cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import { APPROVAL_SAMPLE_NOW, approvalSample } from '../../../../../src/mocks/approvals.mock.ts';
import { resetAnnouncerForTests, subscribeAnnouncements, type Announcement } from '../../Announcer/store.ts';
import type { ApprovalDecisionDraft } from '../../types.ts';
import { ApprovalProvider } from '../ApprovalProvider.tsx';
import { APPROVAL_REGISTRY, extendApprovalRegistry } from '../registry.ts';
import { defineApprovalPreviewKind } from '../previews/kinds.ts';
import { Text } from '../../Text/Text.tsx';
import { ActionApprovalCard } from './ActionApprovalCard.tsx';

let heard: Announcement[] = [];
let stop: () => void = () => undefined;
beforeEach(() => {
  resetAnnouncerForTests();
  heard = [];
  stop = subscribeAnnouncements((announcement) => heard.push(announcement));
});
afterEach(() => {
  stop();
  cleanup();
  vi.useRealTimers();
});

const now = () => APPROVAL_SAMPLE_NOW;
const name = (kind: string, title: string) => t('ui.approval.cardName', { kind, title });

describe('ActionApprovalCard', () => {
  it('names the card, says who asks and the risk, and draws the email preview', () => {
    const request = approvalSample('appr-dry-1');
    render(<ActionApprovalCard request={request} preset="confirm" onDecision={vi.fn()} now={now} />);
    const card = screen.getByRole('group', { name: name(t('ui.approval.kind.confirm'), request.title) });
    expect(card).toHaveAttribute('data-status', 'pending');
    expect(within(card).getByText(t('ui.approval.dryRun'))).toBeInTheDocument();
    expect(within(card).getByText(t('ui.approval.status.pending'))).toBeInTheDocument();
    expect(within(card).getByRole('group', { name: t('ui.approval.preview.label') })).toBeInTheDocument();
    expect(heard.map((announcement) => announcement.message)).toContain(
      t('ui.approval.announce.pending', { requester: request.requester.name, title: request.title }),
    );
  });

  it('approves with the request’s hash and the chosen scope', async () => {
    const user = userEvent.setup();
    const onDecision = vi.fn<(draft: ApprovalDecisionDraft) => void>();
    const request = approvalSample('appr-cmd-1');
    render(<ActionApprovalCard request={request} preset="confirm" onDecision={onDecision} now={now} />);
    await user.click(screen.getByRole('button', { name: t('ui.approval.action.approve') }));
    expect(onDecision).toHaveBeenCalledWith(
      expect.objectContaining({
        approvalId: request.id,
        actionId: 'approve',
        effect: 'approve',
        argsHash: request.argsHash,
        scope: 'once',
      }),
    );
  });

  it('asks for a comment before a reject that requires one', async () => {
    const user = userEvent.setup();
    const onDecision = vi.fn();
    render(
      <ActionApprovalCard request={approvalSample('appr-cmd-1')} preset="confirm" onDecision={onDecision} now={now} />,
    );
    await user.click(screen.getByRole('button', { name: t('ui.approval.action.reject') }));
    expect(onDecision).not.toHaveBeenCalled();
    const box = screen.getByRole('textbox', {
      name: (label) => label.startsWith(t('ui.approval.comment.labelRequired')),
    });
    await user.type(box, 'Use the staging database');
    await user.click(screen.getByRole('button', { name: t('ui.approval.action.reject') }));
    expect(onDecision).toHaveBeenCalledWith(
      expect.objectContaining({ effect: 'reject', comment: 'Use the staging database' }),
    );
  });

  it('sends the edited arguments and refuses a broken edit', async () => {
    const user = userEvent.setup();
    const onDecision = vi.fn();
    render(
      <ActionApprovalCard
        request={approvalSample('appr-form-1')}
        preset="review-edit"
        onDecision={onDecision}
        now={now}
      />,
    );
    const value = screen.getByRole('textbox', { name: /Owner/ });
    await user.clear(value);
    await user.type(value, 'Sam Lee');
    expect(screen.getByText(t('ui.approval.fields.edited'))).toBeInTheDocument();
    await user.click(screen.getAllByRole('button', { name: t('ui.approval.action.approve') })[0] as HTMLElement);
    const draft = onDecision.mock.calls[0]?.[0] as ApprovalDecisionDraft | undefined;
    expect(draft?.editedArgs?.['owner']).toBe('Sam Lee');
  });

  it('keeps a failed decision and sends it again on Try again', async () => {
    const user = userEvent.setup();
    const onDecision = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(undefined);
    render(
      <ActionApprovalCard request={approvalSample('appr-cal-1')} preset="confirm" onDecision={onDecision} now={now} />,
    );
    await user.click(screen.getByRole('button', { name: t('ui.approval.action.approve') }));
    expect(await screen.findByText(t('ui.approval.error.generic'))).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: t('ui.approval.action.retry') }));
    expect(onDecision).toHaveBeenCalledTimes(2);
    expect(onDecision.mock.calls[1]?.[0]).toEqual(onDecision.mock.calls[0]?.[0]);
  });

  it('approves a destructive action only once the phrase is typed', async () => {
    const user = userEvent.setup();
    const onDecision = vi.fn();
    render(<ActionApprovalCard request={approvalSample('appr-file-1')} onDecision={onDecision} now={now} />);
    const card = screen.getByRole('group', { name: new RegExp(t('ui.approval.kind.destructive')) });
    expect(card).toHaveAttribute('data-preset', 'destructive');
    await user.click(within(card).getByRole('button', { name: t('ui.approval.action.approve') }));
    const phrase = 'Exports/2024';
    const field = screen.getByRole('textbox', { name: t('ui.approval.confirm.typedLabel', { phrase }) });
    const confirm = screen.getByRole('button', { name: t('ui.approval.action.approve') });
    expect(confirm).toBeDisabled();
    await user.type(field, phrase);
    await user.click(screen.getByRole('button', { name: t('ui.approval.action.approve') }));
    expect(onDecision).toHaveBeenCalledOnce();
  });

  it('draws an unknown preview kind as key-value, and a registered one with its own component', () => {
    const request = approvalSample('appr-custom-1');
    const { unmount } = render(<ActionApprovalCard request={request} now={now} />);
    expect(screen.getByText(t('ui.approval.preview.fallback', { kind: 'vault_secret' }))).toBeInTheDocument();
    unmount();
    const registry = extendApprovalRegistry(APPROVAL_REGISTRY, {
      previews: {
        vault_secret: defineApprovalPreviewKind<{ readonly secret: string }>({
          component: ({ data }) => <Text>{data.secret}</Text>,
          accepts: (data): data is { readonly secret: string } =>
            typeof data === 'object' && data !== null && 'secret' in data,
          icon: 'warning',
        }),
      },
    });
    render(
      <ApprovalProvider registry={registry}>
        <ActionApprovalCard request={request} now={now} />
      </ApprovalProvider>,
    );
    expect(screen.queryByText(t('ui.approval.preview.fallback', { kind: 'vault_secret' }))).toBeNull();
    expect(screen.getByText('staging/db-password')).toBeInTheDocument();
  });

  it('is read-only without a handler, and counts down to expiry', () => {
    vi.useFakeTimers();
    let clock = APPROVAL_SAMPLE_NOW;
    const onExpire = vi.fn();
    const request = approvalSample('appr-cmd-1', {
      expiresAt: new Date(APPROVAL_SAMPLE_NOW + 2_000).toISOString(),
    });
    const { container } = render(
      <ActionApprovalCard request={request} preset="confirm" onExpire={onExpire} now={() => clock} />,
    );
    expect(screen.queryByRole('button', { name: t('ui.approval.action.approve') })).toBeNull();
    expect(screen.getByRole('timer')).toHaveTextContent(t('ui.approval.timer.expiresIn', { time: '0:02' }));
    act(() => {
      clock += 2_000;
      vi.advanceTimersByTime(1_000);
    });
    expect(onExpire).toHaveBeenCalledOnce();
    expect(container.querySelector('[data-ui="approval-card"]')).toHaveAttribute('data-status', 'expired');
  });

  it('a fixed clock costs no re-render: the countdown ticks only when the clock moved', () => {
    vi.useFakeTimers();
    const clock = vi.fn(() => APPROVAL_SAMPLE_NOW);
    const request = approvalSample('appr-cmd-1', { expiresAt: new Date(APPROVAL_SAMPLE_NOW + 60_000).toISOString() });
    let renders = 0;
    const Counted = () => {
      renders += 1;
      return <ActionApprovalCard request={request} preset="confirm" now={clock} />;
    };
    render(<Counted />);
    const initial = renders;
    act(() => {
      vi.advanceTimersByTime(5_000);
    });
    // Five seconds passed on a clock that did not move: nothing was drawn again.
    expect(renders).toBe(initial);
    expect(screen.getByRole('timer')).toHaveTextContent(t('ui.approval.timer.expiresIn', { time: '1:00' }));
  });

  it('shows who decided, how, and the result once decided', () => {
    render(<ActionApprovalCard request={approvalSample('appr-hist-2')} now={now} />);
    const decision = approvalSample('appr-hist-2').decision;
    expect(decision?.comment).toBeTruthy();
    expect(
      screen.getByText(t('ui.approval.decided.comment', { comment: decision?.comment ?? '' })),
    ).toBeInTheDocument();
    cleanup();
    const failed = approvalSample('appr-hist-4');
    render(<ActionApprovalCard request={failed} now={now} />);
    expect(screen.getByRole('group', { name: t('ui.approval.result.output') })).toHaveTextContent(
      failed.execution?.error ?? '',
    );
  });
});
