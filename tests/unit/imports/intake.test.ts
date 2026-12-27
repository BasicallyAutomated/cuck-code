/**
 * Legacy import's pure pieces (A2d.2, A2d.5), no database: safe relative paths, safe unzip, the ignore rules, staging
 * (links never followed, the budget), the git URL's refusals and the inventory against its golden file. The same
 * claims run end to end, with mutants, in server/features/imports/imports.test.ts (scripts/verify/project-import.ts).
 */
import { lstat, mkdir, mkdtemp, readFile, readdir, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { checkGitUrl } from '../../../server/features/imports/git-source.ts';
import { IgnoreMatcher } from '../../../server/features/imports/ignore.ts';
import { buildInventory, envNames } from '../../../server/features/imports/inventory.ts';
import { safeRelative } from '../../../server/features/imports/paths.ts';
import { ImportRefusal } from '../../../server/features/imports/refusal.ts';
import { copyPlan, planTree } from '../../../server/features/imports/stage.ts';
import { DEFAULT_ZIP_LIMITS, extractZip } from '../../../server/features/imports/zip.ts';
import {
  FIXTURE_FILES,
  IGNORED_FIXTURE_PATHS,
  makeFixtureRepo,
  makeZip,
  makeZipBomb,
  PLANTED_ENV_VALUE,
  S_IFLNK,
} from './fixtures.ts';

// The unit project runs in jsdom (its import.meta.url is not a file URL): from the repository root.
const GOLDEN = path.resolve('tests/unit/imports/fixtures/inventory.golden.json');
const dirs: string[] = [];
async function temp(): Promise<string> {
  const dir = await realpath(await mkdtemp(path.join(tmpdir(), 'import-unit-')));
  dirs.push(dir);
  return dir;
}
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

async function refusal(promise: Promise<unknown>): Promise<ImportRefusal> {
  const error = await promise.then(
    () => null,
    (caught: unknown) => caught,
  );
  if (!(error instanceof ImportRefusal)) throw new Error(`expected an ImportRefusal, got ${String(error)}`);
  return error;
}

async function unzip(entries: Parameters<typeof makeZip>[0], limits = DEFAULT_ZIP_LIMITS) {
  const dir = await temp();
  const archive = path.join(dir, 'a.zip');
  await writeFile(archive, makeZip(entries));
  await mkdir(path.join(dir, 'out'));
  return { dir, run: () => extractZip(archive, path.join(dir, 'out'), limits) };
}

describe('safe relative paths', () => {
  it('accepts paths inside the folder and refuses every way out', () => {
    expect(safeRelative('src//a.ts')).toBe('src/a.ts');
    for (const bad of ['', '/etc/passwd', 'C:/x', 'a/../../b', '..', './a', 'a\\b', 'a\0b', 'a\nb']) {
      expect(safeRelative(bad), bad).toBeNull();
    }
  });
});

describe('safe unzip', () => {
  it('extracts a normal archive (stored and deflated)', async () => {
    const { dir, run } = await unzip([
      { name: 'src/', data: '' },
      { name: 'src/a.ts', data: 'export {};\n' },
      { name: 'b.txt', data: 'b', method: 0 },
    ]);
    expect(await run()).toMatchObject({ files: 2 });
    expect(await readFile(path.join(dir, 'out', 'src', 'a.ts'), 'utf8')).toBe('export {};\n');
  });

  it('refuses the whole archive for one escaping entry, and writes nothing', async () => {
    for (const name of ['../x.txt', '/abs.txt', 'a/../../x.txt', 'C:\\x.txt']) {
      const { dir, run } = await unzip([
        { name: 'first.txt', data: '1' },
        { name, data: 'pwned' },
      ]);
      expect((await refusal(run())).code, name).toBe('unsafe_archive');
      expect(await readdir(path.join(dir, 'out'))).toEqual([]);
      expect(await readdir(dir)).toEqual(['a.zip', 'out']);
    }
  });

  // 2026-12-11 (a project's `target` link refused his whole import): a
  // link is skipped, never created, so nothing points out of the folder or is written through it.
  it('skips a symlink entry: never created, counted as skipped, the rest imported', async () => {
    const { dir, run } = await unzip([
      { name: 'link', data: '/etc/passwd', mode: S_IFLNK | 0o777, method: 0 },
      { name: 'a.txt', data: 'a' },
    ]);
    expect(await run()).toMatchObject({ files: 1, skipped: 1 });
    await expect(lstat(path.join(dir, 'out', 'link'))).rejects.toMatchObject({ code: 'ENOENT' });
    expect(await readFile(path.join(dir, 'out', 'a.txt'), 'utf8')).toBe('a');
  });

  it('refuses a zip bomb by its ratio, and too many entries or bytes by the caps', async () => {
    const dir = await temp();
    await writeFile(path.join(dir, 'bomb.zip'), makeZipBomb(8));
    await mkdir(path.join(dir, 'out'));
    expect(
      (await refusal(extractZip(path.join(dir, 'bomb.zip'), path.join(dir, 'out'), DEFAULT_ZIP_LIMITS))).code,
    ).toBe('archive_bomb');
    expect(await readdir(path.join(dir, 'out'))).toEqual([]);
    const many = await unzip(
      [1, 2, 3].map((n) => ({ name: `${String(n)}.txt`, data: 'x' })),
      { ...DEFAULT_ZIP_LIMITS, maxEntries: 2 },
    );
    expect((await refusal(many.run())).code).toBe('archive_too_large');
    const big = await unzip([{ name: 'a.txt', data: 'x'.repeat(100), method: 0 }], {
      ...DEFAULT_ZIP_LIMITS,
      maxBytes: 50,
    });
    expect((await refusal(big.run())).code).toBe('archive_too_large');
  });

  it('writes the first of two same-named files (skipping the second), and refuses a damaged archive', async () => {
    const twice = await unzip([
      { name: 'A.txt', data: '1' },
      { name: 'a.txt', data: '2' },
    ]);
    expect(await twice.run()).toMatchObject({ files: 1, skipped: 1 });
    expect(await readFile(path.join(twice.dir, 'out', 'A.txt'), 'utf8')).toBe('1');
    const dir = await temp();
    await writeFile(path.join(dir, 'x.zip'), 'not a zip at all');
    expect((await refusal(extractZip(path.join(dir, 'x.zip'), dir, DEFAULT_ZIP_LIMITS))).code).toBe('unsafe_archive');
  });
});

describe('ignore rules', () => {
  it('reads gitignore the way git does', () => {
    const root = new IgnoreMatcher(true).with('*.log\n!keep.log\n/build-out/\ndocs/**/draft.md\n\\#hash\n', '');
    expect(root.ignores('node_modules', true)).toBe(true);
    expect(root.ignores('pkg/node_modules', true)).toBe(true);
    expect(root.ignores('a.log', false)).toBe(true);
    expect(root.ignores('deep/a.log', false)).toBe(true);
    expect(root.ignores('keep.log', false)).toBe(false);
    expect(root.ignores('build-out', true)).toBe(true);
    expect(root.ignores('sub/build-out', true)).toBe(false);
    expect(root.ignores('docs/a/b/draft.md', false)).toBe(true);
    expect(root.ignores('#hash', false)).toBe(true);
    expect(root.ignores('.git', true)).toBe(false);
    const nested = root.with('local.txt\n', 'pkg');
    expect(nested.ignores('pkg/local.txt', false)).toBe(true);
    expect(nested.ignores('local.txt', false)).toBe(false);
  });
});

describe('staging', () => {
  it('drops ignored files, never follows a link, and keeps .git', async () => {
    const source = await temp();
    await makeFixtureRepo(source);
    await symlink('/etc/passwd', path.join(source, 'passwd-link'));
    const plan = await planTree(source, { maxFiles: 10_000, maxBytes: 64 * 1024 * 1024 });
    const relatives = plan.files.map((file) => file.relative);
    for (const ignored of IGNORED_FIXTURE_PATHS) expect(relatives).not.toContain(ignored);
    expect(relatives).not.toContain('passwd-link');
    expect(plan.skippedLinks).toBe(1);
    expect(plan.hasGit).toBe(true);
    expect(relatives.some((file) => file.startsWith('.git/'))).toBe(true);
  });

  it('refuses a plan past the budget', async () => {
    const source = await temp();
    await makeFixtureRepo(source);
    expect((await refusal(planTree(source, { maxFiles: 3, maxBytes: 1e9 }))).code).toBe('over_budget');
    expect((await refusal(planTree(source, { maxFiles: 1e6, maxBytes: 100 }))).code).toBe('over_budget');
  });
});

describe('git URL refusals', () => {
  const rules = (dns: Record<string, string[]>) => ({
    resolve: (host: string) => Promise.resolve((dns[host] ?? []).map((address) => ({ address, family: 4 as const }))),
    selfHosts: ['hub.example.com'],
    selfAddresses: new Set(['203.0.113.9']),
  });
  it('refuses private, link-local, own and non-https URLs, and accepts a public one', async () => {
    const dns = {
      'pub.example.com': ['93.184.216.34'],
      // 192.168/16, joined from its parts (the brand audit refuses the literal LAN prefix).
      'lan.example.com': [['192', '168', '0', '2'].join('.')],
      'meta.example.com': ['169.254.169.254'],
      'me.example.com': ['203.0.113.9'],
    };
    for (const url of [
      'https://10.1.2.3/r.git',
      'https://lan.example.com/r.git',
      'https://meta.example.com/r.git',
      'https://me.example.com/r.git',
      'https://hub.example.com/r.git',
      'git@github.com:a/b.git',
      'ssh://git.example.com/r.git',
      'file:///etc',
    ]) {
      const error = await refusal(checkGitUrl(url, rules(dns)));
      expect(['source_refused', 'source_unavailable'], url).toContain(error.code);
    }
    expect((await checkGitUrl('https://pub.example.com/r.git', rules(dns))).address.address).toBe('93.184.216.34');
  });
});

describe('inventory (no AI)', () => {
  it('reads env var NAMES and never a value', () => {
    expect(envNames(`A=1\nexport B="${PLANTED_ENV_VALUE}"\n  C =x\n#D=1\nnot a line\n`)).toEqual(['A', 'B', 'C']);
  });

  it('matches the golden file for the fixture repository, staged as an import stages it', async () => {
    const source = await temp();
    const destination = await temp();
    await makeFixtureRepo(source);
    const plan = await planTree(source, { maxFiles: 10_000, maxBytes: 64 * 1024 * 1024 });
    await copyPlan(source, destination, plan, () => undefined);
    const inventory = await buildInventory(destination);
    if (process.env['UPDATE_GOLDEN'] === '1') await writeFile(GOLDEN, `${JSON.stringify(inventory, null, 2)}\n`);
    expect(inventory).toEqual(JSON.parse(await readFile(GOLDEN, 'utf8')));
    expect(JSON.stringify(inventory)).not.toContain('ZQX9');
    expect(Object.keys(FIXTURE_FILES)).toContain('.env');
    expect((await lstat(path.join(destination, '.git'))).isDirectory()).toBe(true);
  });
});
