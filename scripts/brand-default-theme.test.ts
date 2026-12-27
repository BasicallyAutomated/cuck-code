/** The default theme: it carries every CC_TOKENS name once, whole colour values, and the file on disk is current. */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { brand } from '#brand';
import { CC_TOKENS } from '../packages/ui/src/theme/tokens.ts';
import { DEFAULT_THEME_FILE, DEFAULT_THEME_LAYER, defaultThemeCss } from './brand-default-theme.ts';
import { REPO_ROOT } from './lib/paths.ts';

describe('defaultThemeCss', () => {
  const css = defaultThemeCss(brand);
  const rootBlock = css.slice(css.indexOf(':root {'), css.indexOf(":root[data-theme='light']"));

  it('declares every --cc-* token exactly once on :root', () => {
    for (const token of CC_TOKENS) {
      const count = rootBlock.split(`\n    ${token}: `).length - 1;
      expect(count, token).toBe(1);
    }
  });

  it('declares nothing else, and no unprefixed token', () => {
    const names = [...rootBlock.matchAll(/^ {4}(--[a-z0-9_-]+):/gm)].map((match) => match[1]);
    expect(names).toEqual([...CC_TOKENS]);
    expect(css).not.toMatch(/var\(--(?!cc-)/);
  });

  it('holds whole colour values, never a bare channel triple', () => {
    for (const match of rootBlock.matchAll(/^ {4}(--cc-color-[a-z0-9-]+): (.+);$/gm)) {
      expect(match[2], match[1]).toMatch(/^(light-dark\(|var\(--cc-|#|rgb|oklch|[A-Za-z]+$)/);
    }
  });

  it('declares every rule inside the tokens.default layer (the app’s own token sheet wins over it)', () => {
    const body = css.slice(css.lastIndexOf('*/') + 2).trim();
    expect(body.startsWith(`@layer ${DEFAULT_THEME_LAYER} {`)).toBe(true);
    expect(body.endsWith('}')).toBe(true);
    expect(body.match(/@layer/g)).toHaveLength(1);
  });

  it('negative control: a drifted file is noticed', () => {
    const drifted = css.replace('--cc-color-bg', '--cc-color-bgx');
    expect(drifted).not.toBe(css);
    expect(drifted.includes('--cc-color-bgx:')).toBe(true);
  });

  it('is what packages/ui ships (run pnpm brand:sync after a brand change)', () => {
    expect(readFileSync(path.join(REPO_ROOT, DEFAULT_THEME_FILE), 'utf8')).toBe(css);
  });
});
