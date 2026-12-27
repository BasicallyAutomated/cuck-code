/**
 * ChatTranscript's focus in a real engine (a real engine blurs a focused node that leaves the page; jsdom does not):
 * a control that leaves a row that stays (a failed reply's Retry, once pressed, gives way to the retried turn) hands
 * focus to its row, never to <body>; a row that leaves with the focused control in it parks focus on the feed.
 *
 * Negative control: before this, pressing such a Retry left focus on <body> (e2e chat/streams.spec.ts, "an interrupted
 * reply keeps its partial text; Retry answers it again").
 */
import 'virtual:brand-tokens.css';
import '@cuckcode/ui/internal/styles/index.css';
import { Button } from '@cuckcode/ui/internal/Button/Button.tsx';
import { useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render } from 'vitest-browser-react';
import { t } from '../../../../src/copy/index.ts';
import { ChatTranscript } from './ChatTranscript.tsx';

afterEach(async () => {
  await cleanup();
});

const label = t('gallery.codingWorkspace.agentTranscript.label');
const RETRY = t('chat.message.retry');
const REMOVE = t('gallery.overlays.menuDelete');

const nextFrame = (): Promise<void> =>
  new Promise((resolve) => {
    requestAnimationFrame(() => {
      setTimeout(resolve, 0);
    });
  });

async function until(predicate: () => boolean, what: string): Promise<void> {
  const deadline = performance.now() + 10_000;
  while (!predicate()) {
    if (performance.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await nextFrame();
  }
}

/** A short chat whose last reply failed: its Retry goes away when pressed; Remove takes the whole row. */
function Session() {
  const [failed, setFailed] = useState(true);
  const [shown, setShown] = useState(true);
  return (
    <div style={{ display: 'grid', blockSize: '480px', inlineSize: '640px' }}>
      <ChatTranscript label={label}>
        <p key="words">Plan a trip</p>
        {shown ? (
          <div key="reply" data-testid="reply">
            <p style={{ margin: 0 }}>Day one…</p>
            {failed ? (
              <Button
                onClick={() => {
                  setFailed(false);
                }}
              >
                {RETRY}
              </Button>
            ) : null}
            <Button
              onClick={() => {
                setShown(false);
              }}
            >
              {REMOVE}
            </Button>
          </div>
        ) : null}
      </ChatTranscript>
    </div>
  );
}

const button = (name: string): HTMLButtonElement | undefined =>
  [...document.querySelectorAll('button')].find((element) => element.innerText.trim() === name);
/** Focuses `control` once the feed shows its rows (it keeps them hidden until it has settled on the newest). */
async function focusOn(control: HTMLElement | undefined): Promise<void> {
  await until(() => {
    control?.focus();
    return control !== undefined && document.activeElement === control;
  }, 'the control to take focus');
}
const replyRow = (): HTMLElement | null =>
  document.querySelector<HTMLElement>('[data-testid="reply"]')?.closest<HTMLElement>('article[data-key]') ?? null;

describe('ChatTranscript focus in a real engine', () => {
  it('a control that leaves a row that stays hands focus to its row, never to <body>', async () => {
    await render(<Session />);
    await until(() => button(RETRY) !== undefined && replyRow() !== null, 'the failed reply');
    const retry = button(RETRY);
    await focusOn(retry);
    retry?.click();
    await until(() => button(RETRY) === undefined, 'Retry gone');
    await until(() => document.activeElement !== document.body, 'focus placed');
    expect(document.activeElement).toBe(replyRow());
  });

  it('a row that leaves with the focused control in it parks focus on the feed', async () => {
    await render(<Session />);
    await until(() => button(REMOVE) !== undefined, 'the reply');
    const remove = button(REMOVE);
    await focusOn(remove);
    remove?.click();
    await until(() => replyRow() === null, 'the row gone');
    await nextFrame();
    expect(document.activeElement).toBe(document.querySelector('[role="feed"]'));
  });
});
