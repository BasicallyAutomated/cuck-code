/**
 * Every generated token has a consumer, so editing a brand value always changes something: a token nothing reads
 * is a brand field that silently does nothing. Consumers are the app's stylesheets and modules (src/** and the UI kits, tests
 * excluded) and the generated stylesheet itself (aliases, the prefers-contrast remap, the syntax classes).
 *
 * Only derived hover/active shades may go unread: they are generated for every interactive role whether or not a
 * feature uses that pair. The schema offers no "for later" steps: a step nothing reads is removed from it.
 */
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { brand } from '../../tests/fixtures/brands/reference.ts';
import { DERIVED_SHADE_ROLES, tokenSegment } from './roles.ts';
import { INTERACTION_STATES } from './shades.ts';
import { generateTokensCss, tokenNames } from './tokens.ts';

/** The app's source and the UI kits it is built from. */
const SOURCE_DIRS = ['src', 'packages/ui/src', 'packages/chat-ui/src'].map((dir) =>
  path.resolve(import.meta.dirname, '../..', dir),
);

const DERIVED_SHADES = new Set(
  DERIVED_SHADE_ROLES.flatMap((role) => INTERACTION_STATES.map((state) => `--color-${tokenSegment(role)}-${state}`)),
);

function sources(): { readonly css: string; readonly modules: string } {
  const css: string[] = [generateTokensCss(brand)];
  const modules: string[] = [];
  for (const dir of SOURCE_DIRS) {
    for (const entry of readdirSync(dir, { recursive: true, encoding: 'utf8' })) {
      if (/\.test\.tsx?$/.test(entry)) continue;
      if (entry.endsWith('.css')) css.push(readFileSync(path.join(dir, entry), 'utf8'));
      else if (/\.tsx?$/.test(entry)) modules.push(readFileSync(path.join(dir, entry), 'utf8'));
    }
  }
  return { css: css.join('\n'), modules: modules.join('\n') };
}

const escape = (name: string): string => name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

describe('generated tokens', () => {
  const { css, modules } = sources();
  /** Read in CSS through var(), or named in a module (inline styles, getPropertyValue). */
  const consumed = (name: string): boolean =>
    new RegExp(`var\\(\\s*${escape(name)}\\s*[,)]`).test(css) || new RegExp(`${escape(name)}(?![\\w-])`).test(modules);
  const names = tokenNames(brand);

  it('are each read somewhere, apart from derived shades', () => {
    const unread = names.filter((name) => !DERIVED_SHADES.has(name) && !consumed(name));
    expect(unread).toEqual([]);
  });
});
