/**
 * SchemeScope in a real engine (jsdom has no light-dark()): inside a scope every colour token resolves to the
 * scope's scheme, whatever the page's theme, so a light and a dark sample can sit side by side.
 */
import 'virtual:brand-tokens.css';
import '../../styles/index.css';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render } from 'vitest-browser-react';
import { t } from '../../../../../src/copy/index.ts';
import { ColorSwatch } from '../ColorSwatch/ColorSwatch.tsx';
import { SchemeScope } from './SchemeScope.tsx';

const root = document.documentElement;

afterEach(async () => {
  root.removeAttribute('data-theme');
  await cleanup();
});

/** What `var(token)` paints as a background on the page under `theme`. */
function pageColor(token: string, theme: 'light' | 'dark'): string {
  root.setAttribute('data-theme', theme);
  const probe = document.createElement('span');
  probe.style.backgroundColor = `var(${token})`;
  document.body.append(probe);
  const color = getComputedStyle(probe).backgroundColor;
  probe.remove();
  return color;
}

describe('SchemeScope', () => {
  it('resolves colour tokens to its own scheme under either page theme', async () => {
    const light = pageColor('--cc-color-accent', 'light');
    const dark = pageColor('--cc-color-accent', 'dark');
    expect(light).not.toBe(dark);
    await render(
      <>
        <SchemeScope scheme="light" label={t('gallery.brand.schemes.light')}>
          <ColorSwatch token="--cc-color-accent" />
        </SchemeScope>
        <SchemeScope scheme="dark" label={t('gallery.brand.schemes.dark')}>
          <ColorSwatch token="--cc-color-accent" />
        </SchemeScope>
      </>,
    );
    const swatches = [...document.querySelectorAll<HTMLElement>('[data-ui="color-swatch"]')];
    for (const theme of ['light', 'dark'] as const) {
      root.setAttribute('data-theme', theme);
      // The swatch's top layer is a gradient of `--_swatch`; resolve the same token as a plain colour inside each.
      const resolved = swatches.map((swatch) => {
        const probe = document.createElement('span');
        probe.style.backgroundColor = 'var(--cc-color-accent)';
        swatch.append(probe);
        const color = getComputedStyle(probe).backgroundColor;
        probe.remove();
        return color;
      });
      expect(resolved).toEqual([light, dark]);
    }
  });
});
