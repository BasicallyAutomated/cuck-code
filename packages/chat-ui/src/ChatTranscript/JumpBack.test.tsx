/**
 * "Jump to your last message" (2026-12-21): the transcript's corner shows it while that row is out of view, never while it is on screen; pressing it
 * brings the row in and focuses it. The host's own corner controls sit in the same stack. (jsdom has no
 * IntersectionObserver: a stand-in reports what the test says is on screen.)
 */
import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CopyText } from '@cuckcode/ui/internal/strings/copy-text.ts';
import { Button } from '@cuckcode/ui/internal/Button/Button.tsx';
import { ChatTranscript } from './ChatTranscript.tsx';

const LABEL = 'Jump to your last message' as CopyText;

/** Where the plain form scrolled a row into view. */
const scrolled = vi.fn();

/** The stand-in's observers, so a test can say whether the watched row is on screen. */
const observers: { callback: IntersectionObserverCallback; targets: Set<Element> }[] = [];

/** The hook looks for its row in the next frame: let it, then say whether that row is on screen. */
async function onScreen(visible: boolean): Promise<void> {
  await act(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => {
          resolve();
        }),
      ),
  );
  act(() => {
    report(visible);
  });
}

function report(visible: boolean): void {
  for (const observer of observers)
    observer.callback(
      [...observer.targets].map((target) => ({ target, isIntersecting: visible }) as IntersectionObserverEntry),
      {} as IntersectionObserver,
    );
}

beforeEach(() => {
  observers.length = 0;
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      readonly entry: { callback: IntersectionObserverCallback; targets: Set<Element> };
      constructor(callback: IntersectionObserverCallback) {
        this.entry = { callback, targets: new Set() };
        observers.push(this.entry);
      }
      observe(target: Element) {
        this.entry.targets.add(target);
      }
      unobserve(target: Element) {
        this.entry.targets.delete(target);
      }
      disconnect() {
        this.entry.targets.clear();
      }
    },
  );
  scrolled.mockClear();
  Element.prototype.scrollIntoView = scrolled;
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function draw(jumpBack: { key: string; label: CopyText } | null) {
  return render(
    <ChatTranscript
      label={'Conversation' as CopyText}
      jumpBack={jumpBack}
      controls={<Button>{'Filter' as CopyText}</Button>}
    >
      <p key="u1">Fix the brakes</p>
      <p key="a1">Done: the brakes no longer lock.</p>
      <p key="u2">Now the drift</p>
      <p key="a2">Working on it.</p>
    </ChatTranscript>,
  );
}

describe('“Jump to your last message”', () => {
  it('shows while the row is out of view, hides while it is on screen; the host’s controls are always there', async () => {
    draw({ key: 'u2', label: LABEL });
    expect(screen.getByRole('button', { name: 'Filter' })).toBeInTheDocument();
    await onScreen(false);
    expect(screen.getByRole('button', { name: LABEL })).toBeInTheDocument();
    act(() => {
      report(true);
    });
    expect(screen.queryByRole('button', { name: LABEL })).not.toBeInTheDocument();
  });

  it('pressing it brings the row in and focuses it', async () => {
    draw({ key: 'u2', label: LABEL });
    await onScreen(false);
    await userEvent.click(screen.getByRole('button', { name: LABEL }));
    const row = screen.getByText('Now the drift').closest('article');
    expect(row).toHaveFocus();
    expect(scrolled).toHaveBeenCalledWith({ block: 'start' });
  });

  it('negative control: no row to go back to, no button', async () => {
    draw(null);
    await onScreen(false);
    expect(screen.queryByRole('button', { name: LABEL })).not.toBeInTheDocument();
  });
});
