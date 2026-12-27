import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { brandDependencies, importBrand } from './load-brand.ts';

const repo = path.resolve(import.meta.dirname, '../..');
const temp = mkdtempSync(path.join(tmpdir(), 'brand-load-'));
afterAll(() => {
  rmSync(temp, { recursive: true, force: true });
});

describe('brandDependencies', () => {
  // Frozen fixtures, not brand/brand.config.ts: splitting the editable brand file into modules must stay legal.
  it('finds the brand file and its local imports', () => {
    // types.ts in turn imports chart-series.ts and syntax-scopes.ts (type-only imports are watched too: they shape
    // validation).
    expect(brandDependencies(path.join(repo, 'tests/fixtures/brands/reference.ts'))).toEqual([
      path.join(repo, 'tests/fixtures/brands/reference.ts'),
      path.join(repo, 'brand/types.ts'),
      path.join(repo, 'brand/chart-series.ts'),
      path.join(repo, 'brand/syntax-scopes.ts'),
    ]);
  });

  it('follows imports transitively (the low-contrast fixture extends the reference brand)', () => {
    expect(brandDependencies(path.join(repo, 'tests/fixtures/brands/low-contrast.ts'))).toEqual([
      path.join(repo, 'tests/fixtures/brands/low-contrast.ts'),
      path.join(repo, 'brand/types.ts'),
      path.join(repo, 'brand/chart-series.ts'),
      path.join(repo, 'brand/syntax-scopes.ts'),
      path.join(repo, 'tests/fixtures/brands/reference.ts'),
    ]);
  });
});

describe('importBrand', () => {
  it('re-imports a changed brand file', async () => {
    const file = path.join(temp, 'inline.ts');
    writeFileSync(file, 'export const brand = { app: { name: "One" } };\n');
    expect((await importBrand(file)).app.name).toBe('One');
    writeFileSync(file, 'export const brand = { app: { name: "Two" } };\n');
    expect((await importBrand(file)).app.name).toBe('Two');
  });

  it('rejects a module without a brand export', async () => {
    const file = path.join(temp, 'empty.ts');
    writeFileSync(file, 'export const nothing = 1;\n');
    await expect(importBrand(file)).rejects.toThrow(/must export the brand object/);
  });

  it('refreshes the whole local import graph under plain Node (what Vite runs the plugin in)', () => {
    // Vitest routes dynamic import() through its own module runner, so exercise the native loader + resolve
    // hook in a child process: an edit to a file the brand imports must be picked up on the next load.
    const brandFile = path.join(temp, 'graph.ts');
    const palette = path.join(temp, 'palette.ts');
    writeFileSync(brandFile, "import { accent } from './palette.ts';\nexport const brand = { accent };\n");
    writeFileSync(palette, "export const accent: string = '#111111';\n");
    const script = `
      import { writeFileSync } from 'node:fs';
      import { importBrand } from ${JSON.stringify(pathToFileURL(path.join(import.meta.dirname, 'load-brand.ts')).href)};
      const first = await importBrand(${JSON.stringify(brandFile)});
      writeFileSync(${JSON.stringify(palette)}, "export const accent: string = '#222222';\\n");
      const second = await importBrand(${JSON.stringify(brandFile)});
      console.log(JSON.stringify([first.accent, second.accent]));
    `;
    const output = execFileSync(process.execPath, ['--input-type=module', '--eval', script], { encoding: 'utf8' });
    expect(JSON.parse(output.trim())).toEqual(['#111111', '#222222']);
  });
});
