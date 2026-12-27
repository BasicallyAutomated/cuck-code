/**
 * A1.11: the app loads the kit's default theme (`@cuckcode/ui/theme/default.css`, layer `tokens.default`) under its
 * generated token sheet, as src/main.tsx does (and tests/setup/browser.ts after it). In a real engine: the default
 * theme's rules are there, and the brand sheet's kit aliases win over them, so a person's choices (reduced motion
 * here) still reach the kit. The negative control loads the same file unlayered and shows the choice lost.
 */
import { afterEach, describe, expect, it } from 'vitest';
import defaultThemeText from '@cuckcode/ui/theme/default.css?raw';

const root = document.documentElement;
const token = (name: string): string => getComputedStyle(root).getPropertyValue(name).trim();
/** A zero duration as either form (the app's `--duration-*` are registered `<time>`s, which compute to `0s`). */
const zero = (value: string): boolean => /^0m?s$/.test(value);

function layerRules(sheet: CSSStyleSheet, name: string): CSSLayerBlockRule[] {
  const found: CSSLayerBlockRule[] = [];
  for (const rule of [...sheet.cssRules]) if (rule instanceof CSSLayerBlockRule && rule.name === name) found.push(rule);
  return found;
}

afterEach(() => {
  root.removeAttribute('data-reduced-motion');
  for (const node of document.querySelectorAll('style[data-test-unlayered]')) node.remove();
});

describe('the kit default theme in the app', () => {
  it('is loaded, in the tokens.default layer', () => {
    const layers = [...document.styleSheets].flatMap((sheet) => layerRules(sheet, 'tokens.default'));
    expect(layers.length).toBeGreaterThan(0);
    const declared = layers.some((layer) =>
      [...layer.cssRules].some(
        (rule) =>
          rule instanceof CSSStyleRule &&
          rule.selectorText === ':root' &&
          rule.style.getPropertyValue('--cc-color-bg') !== '',
      ),
    );
    expect(declared).toBe(true);
  });

  it('lets the brand sheet win: the kit follows reduced motion like the app does', () => {
    expect(zero(token('--cc-duration-fast'))).toBe(false);
    root.setAttribute('data-reduced-motion', 'true');
    expect(zero(token('--duration-fast'))).toBe(true);
    expect(zero(token('--cc-duration-fast'))).toBe(true);
  });

  it('negative control: the same theme unlayered would override the person’s choice for the kit', () => {
    const style = document.createElement('style');
    style.dataset['testUnlayered'] = '';
    // The file's own text, its layer wrapper taken off.
    style.textContent = defaultThemeText.replace(/@layer tokens\.default \{([\s\S]*)\}\s*$/, '$1');
    document.head.append(style);
    root.setAttribute('data-reduced-motion', 'true');
    expect(zero(token('--duration-fast'))).toBe(true);
    expect(zero(token('--cc-duration-fast'))).toBe(false);
  });
});
