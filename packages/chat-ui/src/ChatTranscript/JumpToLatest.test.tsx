/**
 * The transcript engine's follow flag and its one subscriber (one-chat step 13a): "Jump to latest" shows only while
 * the transcript does not follow, steps aside for a control it would cover, and asks the host to jump.
 */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import { createFollowStore } from './follow-store.ts';
import { JumpToLatest } from './JumpToLatest.tsx';

afterEach(cleanup);

const name = t('ui.chat.phone.latest');

describe('the follow store', () => {
  it('starts as asked, notifies only on a change, and stops notifying once unsubscribed', () => {
    const follow = createFollowStore();
    expect(follow.isSticky()).toBe(true);
    expect(createFollowStore(false).isSticky()).toBe(false);
    const listener = vi.fn();
    const stop = follow.subscribe(listener);
    follow.setSticky(true);
    expect(listener).not.toHaveBeenCalled();
    follow.setSticky(false);
    expect(listener).toHaveBeenCalledTimes(1);
    stop();
    follow.setSticky(true);
    expect(listener).toHaveBeenCalledTimes(1);
  });
});

describe('JumpToLatest', () => {
  it('shows while the transcript does not follow, and hides again once it does', () => {
    const follow = createFollowStore();
    render(<JumpToLatest follow={follow} onJump={() => undefined} />);
    expect(screen.queryByRole('button', { name })).toBeNull();
    act(() => {
      follow.setSticky(false);
    });
    expect(screen.getByRole('button', { name })).toBeInTheDocument();
    act(() => {
      follow.setSticky(true);
    });
    expect(screen.queryByRole('button', { name })).toBeNull();
  });

  it('asks the host to jump, and steps aside while suppressed', () => {
    const follow = createFollowStore(false);
    const onJump = vi.fn();
    const view = render(<JumpToLatest follow={follow} onJump={onJump} />);
    fireEvent.click(screen.getByRole('button', { name }));
    expect(onJump).toHaveBeenCalledTimes(1);
    view.rerender(<JumpToLatest follow={follow} suppressed onJump={onJump} />);
    expect(screen.queryByRole('button', { name })).toBeNull();
  });
});
