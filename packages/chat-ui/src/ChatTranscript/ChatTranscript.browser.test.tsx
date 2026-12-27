/**
 * ChatTranscript in a real engine (real layout, real ResizeObserver, real Virtuoso past 60 rows), one-chat step 13b:
 *  - a reply that grows every frame stays pinned to the end, short and long (virtualized);
 *  - a wheel up while it grows stops the following at once: the view never moves down again, and "Jump to latest"
 *    shows; the jump puts focus on the newest row and follows again;
 *  - a bar appearing under the transcript (its box shrinking) keeps the end in view;
 *  - a row at the end that shrinks under a click (a card collapsing) leaves the view following.
 */
import 'virtual:brand-tokens.css';
import '@cuckcode/ui/internal/styles/index.css';
import { useEffect, useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { page } from 'vitest/browser';
import { cleanup, render } from 'vitest-browser-react';
import { t } from '../../../../src/copy/index.ts';
import { ChatTranscript } from './ChatTranscript.tsx';

afterEach(async () => {
  await cleanup();
  await page.viewport(1280, 800);
});

const label = t('gallery.codingWorkspace.agentTranscript.label');
const jumpName = t('ui.chat.phone.latest');

const nextFrame = (): Promise<void> =>
  new Promise((resolve) => {
    const timer = setTimeout(resolve, 50);
    requestAnimationFrame(() => {
      clearTimeout(timer);
      setTimeout(resolve, 0);
    });
  });

async function frames(count: number): Promise<void> {
  for (let i = 0; i < count; i++) await nextFrame();
}

async function until(predicate: () => boolean, what: string): Promise<void> {
  const deadline = performance.now() + 10_000;
  while (!predicate()) {
    if (performance.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await nextFrame();
  }
}

/** What the test makes happen in the session: the reply grows, a bar appears under it, its card collapses. */
const script = new EventTarget();
const grow = (): void => {
  script.dispatchEvent(new Event('grow'));
};
const showBar = (): void => {
  script.dispatchEvent(new Event('bar'));
};
const collapse = (): void => {
  script.dispatchEvent(new Event('collapse'));
};

/** A scripted session: `count` earlier turns, then a reply whose words grow, with a card at its end. */

function Session({ count }: { readonly count: number }) {
  const [words, setWords] = useState(1);
  const [bar, setBar] = useState(false);
  const [open, setOpen] = useState(true);
  useEffect(() => {
    const onGrow = (): void => {
      setWords((n) => n + 8);
    };
    const onBar = (): void => {
      setBar(true);
    };
    const onCollapse = (): void => {
      setOpen(false);
    };
    script.addEventListener('grow', onGrow);
    script.addEventListener('bar', onBar);
    script.addEventListener('collapse', onCollapse);
    return () => {
      script.removeEventListener('grow', onGrow);
      script.removeEventListener('bar', onBar);
      script.removeEventListener('collapse', onCollapse);
    };
  }, []);
  return (
    <div style={{ display: 'grid', gridTemplateRows: 'minmax(0, 1fr) auto', blockSize: '600px', inlineSize: '640px' }}>
      <ChatTranscript label={label} following>
        {Array.from({ length: count }, (_, i) => (
          <p key={`turn-${String(i)}`} style={{ margin: 0, blockSize: `${String(40 + (i % 5) * 12)}px` }}>
            turn {i}
          </p>
        ))}
        <div key="reply" data-testid="reply">
          <p style={{ margin: 0 }}>{'word '.repeat(words * 6)}</p>
          {/* A card at the end that collapses under a click. */}
          <div data-testid="card" style={{ blockSize: open ? '240px' : '40px' }} />
        </div>
      </ChatTranscript>
      {bar ? <div style={{ blockSize: '120px' }}>a plan&apos;s bar</div> : null}
    </div>
  );
}

function scroller(): HTMLElement {
  const region = document.querySelector<HTMLElement>('[data-ui="chat-transcript"] [role="region"]');
  if (region === null) throw new Error('no transcript region');
  return region;
}

const fromEnd = (box: HTMLElement): number => box.scrollHeight - box.scrollTop - box.clientHeight;
/** The transcript has rows to scroll (a long one renders them a frame or two after mounting) and rests at its end. */
async function landed(box: HTMLElement): Promise<void> {
  await until(() => box.scrollHeight > box.clientHeight && fromEnd(box) <= 1, 'landed at the end');
  await frames(5);
  await until(() => fromEnd(box) <= 1, 'still at the end');
}

const jumpShown = (): boolean => document.querySelector(`[data-ui="jump-to-latest"] button`) !== null;

describe.each([
  ['short', 20],
  ['long (virtualized)', 150],
])('ChatTranscript in a real engine, a %s session', (_, count) => {
  it('stays pinned to the end while the reply grows, every frame', async () => {
    await render(<Session count={count} />);
    const box = scroller();
    await landed(box);
    for (let i = 0; i < 30; i++) {
      grow();
      await nextFrame();
      expect(fromEnd(box), `frame ${String(i)}`).toBeLessThanOrEqual(1);
    }
    // Long: the one engine (TranscriptFeed), whose own scroller is the region.
    if (count > 60) expect(box).toHaveAttribute('data-virtuoso-scroller', 'true');
  });

  it('a wheel up stops the following at once; Jump to latest focuses the newest row and follows again', async () => {
    await render(<Session count={count} />);
    const box = scroller();
    await landed(box);
    box.dispatchEvent(new WheelEvent('wheel', { deltaY: -120, bubbles: true, cancelable: true }));
    box.scrollTop -= 400;
    await nextFrame();
    const top = box.scrollTop;
    await until(jumpShown, 'Jump to latest');
    for (let i = 0; i < 20; i++) {
      grow();
      await nextFrame();
      // The reply grows below the view: nothing pulls the view down.
      expect(box.scrollTop, `frame ${String(i)}`).toBeLessThanOrEqual(top + 1);
    }
    const jump = page.getByRole('button', { name: jumpName });
    await jump.click();
    await until(() => fromEnd(box) <= 1, 'back at the end');
    expect(jumpShown()).toBe(false);
    const rows = box.querySelectorAll('[role="feed"] > article, [role="feed"] [data-transcript-row]');
    expect(document.activeElement).toBe(rows[rows.length - 1]);
    for (let i = 0; i < 10; i++) {
      grow();
      await nextFrame();
    }
    expect(fromEnd(box)).toBeLessThanOrEqual(1);
  });

  it('keeps the end in view when a bar appears under it, and when the card at the end collapses under a click', async () => {
    await render(<Session count={count} />);
    const box = scroller();
    await landed(box);
    showBar();
    await frames(3);
    expect(fromEnd(box)).toBeLessThanOrEqual(1);
    const card = document.querySelector<HTMLElement>('[data-testid="card"]');
    if (card === null) throw new Error('no card');
    // Pressed: the card collapses under the held pointer (the view is clamped up, but stays at the end), then released.
    card.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, clientX: 10, clientY: 10 }));
    collapse();
    await frames(2);
    window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }));
    await frames(3);
    expect(jumpShown()).toBe(false);
    for (let i = 0; i < 10; i++) {
      grow();
      await nextFrame();
    }
    expect(fromEnd(box)).toBeLessThanOrEqual(1);
  });
});
