import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PermissionRequestPart } from '../../../../../src/api/contract/index.ts';
import { t } from '../../../../../src/copy/index.ts';
import { resetAnnouncerForTests, subscribeAnnouncements, type Announcement } from '../../Announcer/store.ts';
import { PermissionPrompt } from './PermissionPrompt.tsx';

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
});

const TARGET = 'pnpm test';
const RULE = 'pnpm test:*';
let ids = 0;

function request(status: PermissionRequestPart['status'], patch: Partial<PermissionRequestPart> = {}) {
  ids += 1;
  return {
    type: 'permission_request',
    id: `perm-${String(ids)}`,
    action: 'execute',
    tool: 'cmd.run',
    target: TARGET,
    cwd: '.',
    sessionRule: RULE,
    options: ['allow_once', 'allow_session', 'deny'],
    status,
    decision: null,
    ...patch,
  } satisfies PermissionRequestPart;
}

const cardName = t('ui.code.parts.cardName', { kind: t('ui.code.parts.kind.permission_request'), subject: TARGET });

describe('PermissionPrompt', () => {
  it('asks in words, names the target, and offers the part’s answers in order', () => {
    render(<PermissionPrompt part={request('pending')} onAction={vi.fn()} />);
    const card = screen.getByRole('group', { name: cardName });
    expect(card).toHaveAttribute('data-emphasis', 'attention');
    expect(within(card).getByText(t('ui.code.parts.permission.question.execute'))).toBeInTheDocument();
    expect(within(card).getByText(t('ui.code.parts.permission.tool', { tool: 'cmd.run' }))).toBeInTheDocument();
    const answers = within(card)
      .getAllByRole('button')
      .map((button) => button.textContent);
    expect(answers).toEqual([
      t('ui.code.parts.permission.decision.allow_once'),
      t('ui.code.parts.permission.decision.allow_session', { rule: RULE }),
      t('ui.code.parts.permission.decision.deny'),
    ]);
  });

  it('answers with one permission action naming the request', async () => {
    const user = userEvent.setup();
    const onAction = vi.fn();
    const part = request('pending');
    render(<PermissionPrompt part={part} onAction={onAction} />);
    await user.click(
      screen.getByRole('button', { name: t('ui.code.parts.permission.decision.allow_session', { rule: RULE }) }),
    );
    expect(onAction).toHaveBeenLastCalledWith({ kind: 'permission', requestId: part.id, decision: 'allow_session' });
    await user.click(screen.getByRole('button', { name: t('ui.code.parts.permission.decision.deny') }));
    expect(onAction).toHaveBeenLastCalledWith({ kind: 'permission', requestId: part.id, decision: 'deny' });
  });

  it('offers only the answers the part lists, and waits while one is sent', () => {
    render(<PermissionPrompt part={request('pending', { options: ['allow_once', 'deny'] })} onAction={vi.fn()} busy />);
    const buttons = screen.getAllByRole('button');
    expect(buttons).toHaveLength(2);
    for (const button of buttons) expect(button).toBeDisabled();
  });

  it('shows the session’s mode when given', () => {
    render(<PermissionPrompt part={request('pending')} onAction={vi.fn()} mode="acceptEdits" />);
    expect(screen.getByText(t('ui.code.chrome.mode.acceptEdits'), { exact: false })).toBeInTheDocument();
  });

  it('announces a new pending prompt once (not on a remount), and never takes focus', () => {
    const part = request('pending');
    const before = document.activeElement;
    const { unmount } = render(<PermissionPrompt part={part} onAction={vi.fn()} />);
    expect(document.activeElement).toBe(before);
    unmount();
    render(<PermissionPrompt part={part} onAction={vi.fn()} />);
    const question = t('ui.code.parts.permission.question.execute');
    expect(heard.map((announcement) => announcement.message)).toEqual([
      t('ui.code.parts.permission.announce', { question }),
    ]);
    expect(heard[0]?.politeness).toBe('polite');
  });

  it('once answered: the answer in words, no buttons, no announcement', () => {
    render(<PermissionPrompt part={request('allowed', { decision: 'allow_session' })} onAction={vi.fn()} mode="ask" />);
    const card = screen.getByRole('group', { name: cardName });
    expect(card).toHaveAttribute('data-emphasis', 'default');
    expect(within(card).getByText(t('ui.code.parts.permission.answered.allow_session', { rule: RULE }))).toBeVisible();
    expect(within(card).queryByRole('button')).toBeNull();
    expect(heard).toEqual([]);
  });

  it('an expired request says so and has no buttons (its turn ended; nothing can answer it)', () => {
    render(<PermissionPrompt part={request('expired')} onAction={vi.fn()} />);
    const card = screen.getByRole('group', { name: cardName });
    expect(within(card).getByText(t('ui.code.parts.permission.expired'))).toBeInTheDocument();
    expect(within(card).queryAllByRole('button')).toHaveLength(0);
    expect(heard).toHaveLength(0);
  });

  it('is read-only without an action sink', () => {
    render(<PermissionPrompt part={request('pending')} />);
    expect(screen.queryByRole('button')).toBeNull();
  });
});
