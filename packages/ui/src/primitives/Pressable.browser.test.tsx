/**
 * Pressable visuals in a real engine (computed styles; jsdom has no cascade):
 *  - the library's `components` layer beats the reset's `button { color: inherit }` (filled palettes keep
 *    their own ink), which only holds while the layer-order statement precedes every library stylesheet;
 *  - a disabled control never keeps an enabled look: disabled loses to no toggled/selected state.
 */
import 'virtual:brand-tokens.css';
import '../styles/index.css';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render } from 'vitest-browser-react';
import { t } from '../../../../src/copy/index.ts';
import { Button } from '../Button/Button.tsx';
import { IconButton } from '../IconButton/IconButton.tsx';

afterEach(async () => {
  await cleanup();
});

/** A token's resolved color, as the engine computes it for an element in the same document. */
function tokenColor(token: string): string {
  const probe = document.createElement('span');
  probe.style.color = `var(${token})`;
  document.body.append(probe);
  const value = getComputedStyle(probe).color;
  probe.remove();
  return value;
}

const button = (name: string): HTMLElement => {
  const element = [...document.querySelectorAll<HTMLElement>('button')].find(
    (candidate) => candidate.getAttribute('aria-label') === name || candidate.textContent === name,
  );
  if (element === undefined) throw new Error(`button "${name}" missing`);
  return element;
};

describe('Pressable styles', () => {
  it('filled palettes keep their own ink over the reset (the components layer wins)', async () => {
    await render(
      <>
        <Button variant="primary">{t('gallery.actions.primary')}</Button>
        <Button variant="danger">{t('gallery.actions.danger')}</Button>
      </>,
    );
    expect(getComputedStyle(button(t('gallery.actions.primary'))).color).toBe(tokenColor('--cc-color-accent-fg'));
    expect(getComputedStyle(button(t('gallery.actions.danger'))).color).toBe(tokenColor('--cc-color-danger-fg'));
  });

  it('a pressed toggle that is disabled loses the accent fill and enabled ink, but keeps a neutral "on" fill', async () => {
    await render(
      <>
        <IconButton icon="link" label={t('gallery.actions.iconPin')} pressed tooltip={false} />
        <IconButton icon="link" label={t('gallery.actions.iconPinnedDisabled')} pressed disabled tooltip={false} />
        <IconButton icon="link" label={t('gallery.actions.iconDisabled')} disabled tooltip={false} />
      </>,
    );
    const pressed = getComputedStyle(button(t('gallery.actions.iconPin')));
    const pressedDisabled = getComputedStyle(button(t('gallery.actions.iconPinnedDisabled')));
    const disabled = getComputedStyle(button(t('gallery.actions.iconDisabled')));

    const probe = document.createElement('span');
    probe.style.backgroundColor = 'var(--cc-color-accent-subtle)';
    document.body.append(probe);
    const accentSubtle = getComputedStyle(probe).backgroundColor;
    probe.style.backgroundColor = 'var(--cc-color-surface-sunken)';
    const sunken = getComputedStyle(probe).backgroundColor;
    probe.remove();

    expect(pressed.backgroundColor).toBe(accentSubtle);
    expect(pressed.color).toBe(tokenColor('--cc-color-fg'));

    expect(pressedDisabled.color).toBe(tokenColor('--cc-color-fg-subtle'));
    expect(pressedDisabled.backgroundColor).toBe(sunken);
    expect(pressedDisabled.borderTopColor).toBe(tokenColor('--cc-color-border'));
    expect(pressedDisabled.cursor).toBe('not-allowed');
    // Still distinguishable from the same control disabled while off.
    expect(pressedDisabled.backgroundColor).not.toBe(disabled.backgroundColor);
    expect(disabled.color).toBe(tokenColor('--cc-color-fg-subtle'));
  });
});
