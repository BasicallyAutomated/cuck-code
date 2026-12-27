import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import { AnnouncerRegion } from './Announcer.tsx';
import { announce, DEDUPE_WINDOW_MS, resetAnnouncerForTests } from './store.ts';

beforeEach(() => {
  resetAnnouncerForTests();
  vi.useFakeTimers({ toFake: ['performance'] });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

/** Counts announcements the way a screen reader sees them: text nodes added to the live region. */
function observe(region: HTMLElement): { readonly additions: string[] } {
  const additions: string[] = [];
  new MutationObserver((records) => {
    for (const record of records) for (const node of record.addedNodes) additions.push(node.textContent ?? '');
  }).observe(region, { childList: true, subtree: true });
  return { additions };
}

const copied = t('ui.codeBlock.copied');
const failed = t('ui.codeBlock.copyFailed');

describe('Announcer', () => {
  it('speaks politely and assertively through separate regions', () => {
    render(<AnnouncerRegion />);
    act(() => {
      announce(copied);
      announce(failed, 'assertive');
    });
    expect(screen.getByRole('status')).toHaveTextContent(copied);
    expect(screen.getByRole('alert')).toHaveTextContent(failed);
  });

  it('drops identical consecutive messages inside the window', async () => {
    render(<AnnouncerRegion />);
    const polite = observe(screen.getByRole('status'));
    act(() => {
      announce(copied);
      announce(copied);
      announce(copied);
    });
    await Promise.resolve();
    expect(polite.additions).toEqual([copied]);
  });

  it('the window slides while repeats continue, and a later repeat is spoken again', async () => {
    render(<AnnouncerRegion />);
    const polite = observe(screen.getByRole('status'));
    act(() => {
      announce(copied);
    });
    for (let i = 0; i < 3; i++) {
      vi.advanceTimersByTime(DEDUPE_WINDOW_MS / 2);
      act(() => {
        announce(copied);
      });
    }
    vi.advanceTimersByTime(DEDUPE_WINDOW_MS + 1);
    act(() => {
      announce(copied);
    });
    await Promise.resolve();
    expect(polite.additions).toEqual([copied, copied]);
  });

  it('a different message in between breaks the run', async () => {
    render(<AnnouncerRegion />);
    const polite = observe(screen.getByRole('status'));
    act(() => {
      announce(copied);
      announce(failed);
      announce(copied);
    });
    await Promise.resolve();
    expect(polite.additions).toEqual([copied, failed, copied]);
  });
});
