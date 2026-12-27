/**
 * A published site never carries the project's own data folder (its plans, knowledge and scratch): on 2026-11-26 a
 * Front Pages publish served `.cuckcode/plans/<plan>.md` beside the site. Both packers: the in-app page publish
 * (walkBuild) and the AutoHUB publish (listSite).
 */
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { listSite } from '../app-link/transfers/build.ts';
import { walkBuild } from './bundle.ts';

let dir = '';
beforeAll(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'cc-data-skip-'));
  await mkdir(path.join(dir, '.cuckcode', 'plans'), { recursive: true });
  await mkdir(path.join(dir, 'css'), { recursive: true });
  await writeFile(path.join(dir, 'index.html'), '<h1>site</h1>');
  await writeFile(path.join(dir, 'css', 'a.css'), 'h1{}');
  await writeFile(path.join(dir, '.cuckcode', 'plans', 'p.md'), '# plan');
});
afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

const paths = (files: readonly { readonly path: string }[]) => files.map((f) => f.path).sort();

describe('the project data folder is never published', () => {
  it('walkBuild skips it; without the name it would be packed (negative control)', async () => {
    expect(paths((await walkBuild(dir, '.cuckcode')).files)).toEqual(['css/a.css', 'index.html']);
    expect(paths((await walkBuild(dir)).files)).toContain('.cuckcode/plans/p.md');
  });

  it('listSite skips it; without the name it would be sent (negative control)', async () => {
    const named = await listSite(dir, { maxBytes: 1_000_000 }, '.cuckcode');
    expect(paths(named)).toEqual(['css/a.css', 'index.html']);
    expect(paths(await listSite(dir, { maxBytes: 1_000_000 }))).toContain('.cuckcode/plans/p.md');
  });
});
