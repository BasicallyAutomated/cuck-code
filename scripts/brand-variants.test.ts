import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { BrandConfig } from '../brand/types.ts';
import { brandAssetsDir } from '../tools/vite-plugin-brand/load-brand.ts';
import { checkAll, listVariants, promoteVariant, useVariant, VariantError } from './brand-variants.ts';
import { planPromotion, PromoteError } from './lib/brand-promote.ts';
import { readActiveVariant, resolveDevBrand, variantNames, variantPaths } from './lib/brand-variants.ts';
import { REPO_ROOT } from './lib/paths.ts';
import { makeTempDir } from './lib/testing.ts';

/** A throwaway repo root holding a copy of the brand (config, types, art) and the variants given. */
function tempRepo(variants: Readonly<Record<string, string>>): { readonly root: string; readonly cleanup: () => void } {
  const { dir, cleanup } = makeTempDir('brand-variants');
  const brandDir = path.join(dir, 'brand');
  mkdirSync(path.join(brandDir, 'variants'), { recursive: true });
  for (const file of ['brand.config.ts', 'types.ts', 'chart-series.ts', 'syntax-scopes.ts']) {
    cpSync(path.join(REPO_ROOT, 'brand', file), path.join(brandDir, file));
  }
  cpSync(path.join(REPO_ROOT, 'brand', 'assets'), path.join(brandDir, 'assets'), { recursive: true });
  for (const [name, body] of Object.entries(variants)) {
    writeFileSync(
      path.join(brandDir, 'variants', `${name}.ts`),
      `import { brand as base } from '../brand.config.ts';\nimport { defineBrand } from '../types.ts';\nexport const brand = defineBrand({ ...base, ${body} });\n`,
    );
  }
  return { root: dir, cleanup };
}

let fresh = 0;
async function importFresh(file: string): Promise<BrandConfig> {
  fresh += 1;
  return ((await import(`${pathToFileURL(file).href}?fresh=${String(fresh)}`)) as { brand: BrandConfig }).brand;
}

const ROUNDER = "radiusRoles: { ...base.radiusRoles, control: 'full', panel: 'lg' }";
const THICKER = 'icon: { ...base.icon, strokeWidth: 2.2 }, focusRing: { width: "3px", offset: "2px" }';
const UNREADABLE = "color: { ...base.color, fgSubtle: { light: '#DDDDDD', dark: base.color.fgSubtle.dark } }";

describe('the saved variants in this repo', () => {
  it('are all valid brands (what brand:check runs)', async () => {
    const { ok, lines } = await checkAll(REPO_ROOT);
    expect(ok, lines.join('\n')).toBe(true);
    expect(variantNames(REPO_ROOT)).toEqual(expect.arrayContaining(['dusk', 'high-contrast']));
  });

  it('share the main brand art', () => {
    expect(brandAssetsDir(path.join(REPO_ROOT, 'brand', 'variants', 'dusk.ts'))).toBe(
      path.join(REPO_ROOT, 'brand', 'assets'),
    );
    expect(brandAssetsDir(path.join(REPO_ROOT, 'brand', 'brand.config.ts'))).toBe(
      path.join(REPO_ROOT, 'brand', 'assets'),
    );
    expect(brandAssetsDir('/x/fixtures/rebrand.ts')).toBe(path.normalize('/x/fixtures/assets'));
  });
});

describe('the dev server brand (resolveDevBrand)', () => {
  let repo: ReturnType<typeof tempRepo>;
  beforeEach(() => {
    repo = tempRepo({ rounder: ROUNDER });
  });
  afterEach(() => {
    repo.cleanup();
  });

  it('is the main brand unless a variant is active, and only for the dev server', () => {
    const { root } = repo;
    const main = variantPaths(root).main;
    const variant = path.join(root, 'brand', 'variants', 'rounder.ts');
    expect(resolveDevBrand({ root, env: {}, command: 'serve', mode: 'development' })).toEqual({ file: main });
    writeFileSync(variantPaths(root).active, 'rounder\n');
    expect(readActiveVariant(root)).toBe('rounder');
    expect(resolveDevBrand({ root, env: {}, command: 'serve', mode: 'development' })).toEqual({
      file: variant,
      variant: 'rounder',
    });
    // Builds, Vitest and BRAND_FILE never see it.
    expect(resolveDevBrand({ root, env: {}, command: 'build', mode: 'web' })).toEqual({ file: main });
    expect(resolveDevBrand({ root, env: {}, command: 'serve', mode: 'test' })).toEqual({ file: main });
    expect(resolveDevBrand({ root, env: { BRAND_FILE: 'x/b.ts' }, command: 'serve', mode: 'dev' }).file).toBe(
      path.resolve('x/b.ts'),
    );
  });

  it('falls back to the main brand, with a warning, when the active variant is gone', () => {
    const { root } = repo;
    writeFileSync(variantPaths(root).active, 'vanished\n');
    const dev = resolveDevBrand({ root, env: {}, command: 'serve', mode: 'development' });
    expect(dev.file).toBe(variantPaths(root).main);
    expect(dev.warning).toMatch(/vanished/);
  });
});

describe('brand:use and brand:variants', () => {
  let repo: ReturnType<typeof tempRepo>;
  beforeEach(() => {
    repo = tempRepo({ rounder: ROUNDER, unreadable: UNREADABLE });
  });
  afterEach(() => {
    repo.cleanup();
  });

  it('points the dev server at a variant and back', async () => {
    const { root } = repo;
    const lines = await useVariant(root, 'rounder', false);
    expect(lines.join('\n')).toMatch(/previews "rounder"/);
    expect(readActiveVariant(root)).toBe('rounder');
    expect((await listVariants(root)).find((line) => line.startsWith('*'))).toMatch(/rounder/);
    await useVariant(root, undefined, true);
    expect(existsSync(variantPaths(root).active)).toBe(false);
    expect((await listVariants(root))[0]).toMatch(/^\* \(main\)/);
  });

  it('refuses an unknown or invalid variant, and leaves the preview alone', async () => {
    const { root } = repo;
    await expect(useVariant(root, 'nope', false)).rejects.toThrow(VariantError);
    await expect(useVariant(root, 'unreadable', false)).rejects.toThrow(/fgSubtle/);
    expect(readActiveVariant(root)).toBeUndefined();
  });

  it('lists each variant with its contrast summary and flags invalid ones', async () => {
    const lines = (await listVariants(repo.root)).join('\n');
    expect(lines).toMatch(/rounder +\d+ pairs, 0 below minimum/);
    expect(lines).toMatch(/unreadable +\d+ pairs, [1-9]\d* below minimum.*INVALID/);
  });

  it('fails the variant check on a variant that would not build', async () => {
    const { ok, lines } = await checkAll(repo.root);
    expect(ok).toBe(false);
    expect(lines.join('\n')).toMatch(/"unreadable".*invalid[\s\S]*contrast \(light\): fgSubtle/);
  });
});

describe('brand:promote', () => {
  let repo: ReturnType<typeof tempRepo>;
  beforeEach(() => {
    repo = tempRepo({
      rounder: ROUNDER,
      thicker: THICKER,
      unreadable: UNREADABLE,
      renamed: "app: { ...base.app, identifier: 'org.other.relay' }",
    });
  });
  afterEach(() => {
    repo.cleanup();
  });

  const mainText = (): string => readFileSync(variantPaths(repo.root).main, 'utf8');

  it('writes the variant into the main brand file, keeping its comments and layout', async () => {
    const before = mainText();
    const lines = await promoteVariant(repo.root, 'rounder', { dryRun: false, sync: false });
    expect(lines.join('\n')).toMatch(/1 field\(s\) differ[\s\S]*radiusRoles/);
    const after = mainText();
    // Every comment line of the original survives.
    for (const comment of before.split('\n').filter((line) => line.trim().startsWith('//'))) {
      expect(after).toContain(comment);
    }
    expect(after).toMatch(/control: 'full'/);
    const promoted = await importFresh(variantPaths(repo.root).main);
    const variant = await importFresh(path.join(repo.root, 'brand', 'variants', 'rounder.ts'));
    expect(promoted).toEqual(variant);
    // Only the changed atom's lines moved.
    const changed = after.split('\n').filter((line, index) => line !== before.split('\n')[index]);
    expect(changed.length).toBeLessThanOrEqual(4);
  });

  it('handles nested fields and several top-level ones', async () => {
    await promoteVariant(repo.root, 'thicker', { dryRun: false, sync: false });
    const promoted = await importFresh(variantPaths(repo.root).main);
    expect(promoted.icon.strokeWidth).toBe(2.2);
    expect(promoted.focusRing.width).toBe('3px');
    expect(mainText()).toMatch(/strokeWidth: 2\.2, glyphs: 'brand'/);
  });

  it('writes nothing on a dry run, or when nothing differs', async () => {
    const before = mainText();
    const dry = await promoteVariant(repo.root, 'rounder', { dryRun: true, sync: false });
    expect(dry.join('\n')).toMatch(/Dry run/);
    expect(mainText()).toBe(before);
    await promoteVariant(repo.root, 'rounder', { dryRun: false, sync: false });
    const again = await promoteVariant(repo.root, 'rounder', { dryRun: false, sync: false });
    expect(again.join('\n')).toMatch(/Nothing to do/);
  });

  it('refuses a variant brand:check would fail, and the sticky identity', async () => {
    const before = mainText();
    await expect(promoteVariant(repo.root, 'unreadable', { dryRun: false, sync: false })).rejects.toThrow(
      /brand:check would fail/,
    );
    await expect(promoteVariant(repo.root, 'renamed', { dryRun: false, sync: false })).rejects.toThrow(
      /sticky identity/,
    );
    expect(mainText()).toBe(before);
  });
});

describe('planPromotion (the source edit)', () => {
  const source = [
    "import { defineBrand } from './types.ts';",
    'export const brand = defineBrand({',
    '  // the palette',
    '  color: {',
    "    bg: { light: 'a', dark: 'b' }, // page",
    "    fg: { light: 'c', dark: 'd' }",
    '  },',
    '  size: 1',
    '});',
  ].join('\n');
  const base = { color: { bg: { light: 'a', dark: 'b' }, fg: { light: 'c', dark: 'd' } }, size: 1 };

  it('replaces only the changed atom and appends new fields', () => {
    const next = {
      color: { bg: { light: 'A', dark: 'b' }, fg: { light: 'c', dark: 'd' }, accent: { light: 'e', dark: 'f' } },
      size: 2,
    };
    const { text, changes } = planPromotion(source, base, next);
    expect(changes).toHaveLength(3);
    expect(text).toContain("    bg: { light: 'A', dark: 'b' }, // page");
    expect(text).toContain('  // the palette');
    expect(text).toMatch(/fg: \{ light: 'c', dark: 'd' \},\s*accent: \{ light: 'e', dark: 'f' \},\s*\},/);
    expect(text).toContain('  size: 2');
  });

  it('refuses to drop a field', () => {
    expect(() => planPromotion(source, base, { color: base.color })).toThrow(PromoteError);
  });
});
