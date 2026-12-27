import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import { Kbd } from './Kbd.tsx';

afterEach(cleanup);

/** What assistive technology reads: the visually hidden names (glyphs and separators are aria-hidden). */
function spoken(container: HTMLElement): string {
  return [...container.querySelectorAll('kbd kbd')]
    .map((key) => [...key.children].find((child) => child.getAttribute('aria-hidden') !== 'true')?.textContent)
    .join(' ');
}

describe('Kbd', () => {
  it('speaks punctuation keys by name and keeps the character on the keycap', () => {
    const { container } = render(<Kbd chord="Mod+-" />);
    expect(spoken(container)).toMatch(new RegExp(`${t('ui.kbd.symbolNames.minus')}$`));
    const glyphs = [...container.querySelectorAll('kbd kbd [aria-hidden="true"]')].map((node) => node.textContent);
    expect(glyphs.at(-1)).toBe('-');
  });

  it.each([
    ['Mod+=', t('ui.kbd.symbolNames.equals')],
    ['Mod+,', t('ui.kbd.symbolNames.comma')],
    ['Mod+/', t('ui.kbd.symbolNames.slash')],
    ['Mod+[', t('ui.kbd.symbolNames.bracketLeft')],
  ])('%s ends with the spoken name %s', (chord, name) => {
    const { container } = render(<Kbd chord={chord} />);
    expect(spoken(container).endsWith(name)).toBe(true);
  });

  it('letters and digits are their own names', () => {
    const { container } = render(<Kbd chord="Mod+K" />);
    expect(spoken(container).endsWith(' K')).toBe(true);
    cleanup();
    const zero = render(<Kbd chord="Mod+0" />);
    expect(spoken(zero.container).endsWith(' 0')).toBe(true);
  });
});
