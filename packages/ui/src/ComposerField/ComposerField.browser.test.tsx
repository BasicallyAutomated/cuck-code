/**
 * ComposerField in a real engine: the field turns into a panel-cornered card once the text wraps past one line (and back),
 * without the switch changing the text's width; the focus ring is the pill's and shows for the text's focus only.
 */
import 'virtual:brand-tokens.css';
import '../styles/index.css';
import { useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { userEvent } from 'vitest/browser';
import { cleanup, render } from 'vitest-browser-react';
import { t } from '../../../../src/copy/index.ts';
import { ComposerAction } from '../ComposerAction/ComposerAction.tsx';
import { ComposerField } from './ComposerField.tsx';

function Controlled({ initial = '' }: { readonly initial?: string }) {
  const [value, setValue] = useState(initial);
  return (
    <div style={{ inlineSize: '360px' }}>
      <ComposerField
        label={t('gallery.forms.messageLabel')}
        placeholder={t('gallery.forms.messagePlaceholder')}
        value={value}
        onChange={setValue}
        actions={
          <ComposerAction
            mode="send"
            sendLabel={t('gallery.composer.send')}
            stopLabel={t('gallery.composer.stop')}
            disabled={value.trim() === ''}
            onSend={() => undefined}
            onStop={() => undefined}
          />
        }
      />
    </div>
  );
}

const nextFrame = (): Promise<void> =>
  new Promise((resolve) => {
    requestAnimationFrame(() => {
      resolve();
    });
  });

function shell(): HTMLElement {
  const element = document.querySelector<HTMLElement>('[data-ui="composer-field"]');
  if (element === null) throw new Error('composer field missing');
  return element;
}

function field(): HTMLTextAreaElement {
  const element = shell().querySelector('textarea');
  if (element === null) throw new Error('textarea missing');
  return element;
}

/** The length a token resolves to here (the radius roles are rem lengths). */
function tokenPx(token: string): number {
  const probe = document.createElement('div');
  probe.style.inlineSize = `var(${token})`;
  probe.style.position = 'absolute';
  document.body.append(probe);
  const width = probe.getBoundingClientRect().width;
  probe.remove();
  return width;
}

const radius = (): number => Number.parseFloat(getComputedStyle(shell()).borderStartStartRadius);

async function settle(): Promise<void> {
  // ResizeObserver delivers after layout; two frames cover it in every engine.
  await nextFrame();
  await nextFrame();
}

afterEach(async () => {
  await cleanup();
});

describe('ComposerField', () => {
  it('holds a labelled textbox and its controls inside the pill', async () => {
    const screen = await render(<Controlled />);
    await expect.element(screen.getByRole('textbox', { name: t('gallery.forms.messageLabel') })).toBeVisible();
    const action = screen.getByRole('button', { name: t('gallery.composer.send') }).element();
    expect(shell().contains(action)).toBe(true);
    const box = shell().getBoundingClientRect();
    const button = action.getBoundingClientRect();
    expect(button.right).toBeLessThanOrEqual(box.right);
    expect(button.top).toBeGreaterThanOrEqual(box.top);
    expect(button.bottom).toBeLessThanOrEqual(box.bottom);
  });

  // 150 key presses, each a round trip to the browser driver: more than the default 15 s on a busy machine.
  it(
    'has the field’s corners on one line and the panel’s once the text wraps, without rewrapping the text',
    { timeout: 45_000 },
    async () => {
      await render(<Controlled />);
      await settle();
      expect(shell().hasAttribute('data-multiline')).toBe(false);
      // One line: the field's corners (brand B squared the composer's pill, 2026-11-19).
      expect(radius()).toBeCloseTo(tokenPx('--cc-radius-field'), 0);
      const width = field().getBoundingClientRect().width;

      await userEvent.click(field());
      await userEvent.keyboard('word '.repeat(30));
      await settle();
      expect(shell().hasAttribute('data-multiline')).toBe(true);
      expect(radius()).toBeCloseTo(tokenPx('--cc-radius-panel'), 0);
      expect(field().getBoundingClientRect().width).toBe(width);

      await userEvent.clear(field());
      await userEvent.keyboard('short');
      await settle();
      expect(shell().hasAttribute('data-multiline')).toBe(false);
    },
  );

  it('starts as a card for a restored multi-line draft', async () => {
    await render(<Controlled initial={'one\ntwo\nthree'} />);
    await settle();
    expect(shell().hasAttribute('data-multiline')).toBe(true);
  });

  it('rings the pill while the text has focus, and only then', async () => {
    const screen = await render(<Controlled initial="hello" />);
    expect(getComputedStyle(shell()).outlineStyle).toBe('none');
    await userEvent.click(field());
    expect(getComputedStyle(shell()).outlineStyle).toBe('solid');
    // A quiet in-field ring (the field has focus most of the time): inset, in the strong control edge colour.
    const probe = document.createElement('span');
    probe.style.color = 'var(--cc-color-border-strong)';
    document.body.append(probe);
    expect(getComputedStyle(shell()).outlineColor).toBe(getComputedStyle(probe).color);
    probe.remove();
    expect(Number.parseFloat(getComputedStyle(shell()).outlineOffset)).toBeLessThan(0);
    // The bare text draws no ring of its own inside the pill's.
    expect(getComputedStyle(field()).outlineStyle).toBe('none');

    await userEvent.keyboard('{Tab}');
    const action = screen.getByRole('button', { name: t('gallery.composer.send') }).element();
    expect(document.activeElement).toBe(action);
    expect(getComputedStyle(shell()).outlineStyle).toBe('none');
  });
});
