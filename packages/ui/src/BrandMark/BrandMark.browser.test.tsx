/**
 * BrandMark in a real engine (jsdom has no cascade): exactly one logo variant is rendered visibly — the dark one
 * under an explicit dark theme, the light one under an explicit light theme, and the OS preference's otherwise
 * — so the accessible name is announced once and the brand's dark accent is used on dark surfaces. The accent ink
 * is one element: the logo's shape as a mask over the accent token, in either theme.
 */
import 'virtual:brand-tokens.css';
import '../styles/index.css';
import { logoDarkUrl, logoUrl } from 'virtual:brand-assets';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render } from 'vitest-browser-react';
import { t } from '../../../../src/copy/index.ts';
import { BrandMark } from './BrandMark.tsx';

const root = document.documentElement;

afterEach(async () => {
  root.removeAttribute('data-theme');
  await cleanup();
});

/** The rendered logo images that take up space (the hidden variant is display: none). */
function visibleLogos(): HTMLImageElement[] {
  return [...document.querySelectorAll('img')].filter((img) => getComputedStyle(img).display !== 'none');
}

/** The src attribute as written (the module exports it verbatim; `img.src` would resolve it). */
const srcOf = (img: HTMLImageElement): string | null => img.getAttribute('src');

describe('BrandMark', () => {
  it('shows only the dark logo under an explicit dark theme, and only the light one under light', async () => {
    await render(<BrandMark />);
    root.setAttribute('data-theme', 'dark');
    expect(visibleLogos().map(srcOf)).toEqual([logoDarkUrl]);
    root.setAttribute('data-theme', 'light');
    expect(visibleLogos().map(srcOf)).toEqual([logoUrl]);
  });

  it('scheme pins one variant whatever the theme (a light or dark sample beside the other)', async () => {
    await render(
      <>
        <BrandMark scheme="light" decorative />
        <BrandMark scheme="dark" decorative />
      </>,
    );
    for (const theme of ['dark', 'light']) {
      root.setAttribute('data-theme', theme);
      expect(visibleLogos().map(srcOf)).toEqual([logoUrl, logoDarkUrl]);
    }
  });

  it('follows the OS preference when no theme is pinned', async () => {
    await render(<BrandMark />);
    const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
    expect(visibleLogos().map(srcOf)).toEqual([prefersDark ? logoDarkUrl : logoUrl]);
  });

  it('draws the accent ink as the logo shape filled with the accent token, in either theme', async () => {
    const screen = await render(
      <>
        <BrandMark ink="accent" />
        <BrandMark ink="accent" decorative />
      </>,
    );
    // Named once (the decorative one is hidden), and no image: the art is only the mask.
    await expect.element(screen.getByRole('img', { name: t('ui.brandMark.label') })).toBeVisible();
    expect(screen.getByRole('img').all()).toHaveLength(1);
    expect(document.querySelectorAll('img')).toHaveLength(0);
    const marks = [...document.querySelectorAll<HTMLElement>('[role="img"], [aria-hidden="true"]')];
    expect(marks).toHaveLength(2);
    const probe = document.createElement('span');
    probe.style.backgroundColor = 'var(--cc-color-accent)';
    document.body.append(probe);
    for (const theme of ['light', 'dark']) {
      root.setAttribute('data-theme', theme);
      const accent = getComputedStyle(probe).backgroundColor;
      for (const mark of marks) {
        const style = getComputedStyle(mark);
        expect(style.backgroundColor).toBe(accent);
        expect(style.maskImage).toContain(logoUrl);
        expect(mark.getBoundingClientRect().width).toBeGreaterThan(0);
      }
    }
    probe.remove();
  });

  it('draws the quiet ink as the same shape filled with the muted ink', async () => {
    await render(<BrandMark ink="ink" decorative />);
    const mark = document.querySelector<HTMLElement>('[aria-hidden="true"]');
    if (mark === null) throw new Error('mark missing');
    const probe = document.createElement('span');
    probe.style.backgroundColor = 'var(--cc-color-fg-muted)';
    document.body.append(probe);
    const style = getComputedStyle(mark);
    expect(style.backgroundColor).toBe(getComputedStyle(probe).backgroundColor);
    expect(style.maskImage).toContain(logoUrl);
    probe.remove();
  });

  it('is named once (the hidden variant is out of the accessibility tree), or not at all when decorative', async () => {
    const screen = await render(
      <>
        <BrandMark />
        <BrandMark decorative />
      </>,
    );
    await expect.element(screen.getByRole('img', { name: t('ui.brandMark.label') })).toBeVisible();
    expect(screen.getByRole('img').all()).toHaveLength(1);
  });
});
