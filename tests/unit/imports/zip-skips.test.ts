/**
 * A zip with a link in it still imports (2026-12-11: "The archive entry "Chirp/target): a
 * symbolic-link entry, and a second file of a name already taken, are skipped and counted; every other entry is
 * written. The link is never created (nothing can point outside or be written through it). What stays a refusal:
 * an entry escaping the folder (tests/unit/imports/intake.test.ts).
 *
 * Negative control: before, extractZip threw unsafe_archive for the link and for the duplicate name, writing nothing.
 */
import { lstat, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { DEFAULT_ZIP_LIMITS, extractZip, planZip, readZipEntries } from '../../../server/features/imports/zip.ts';
import { makeZip, S_IFLNK } from './fixtures.ts';

const dirs: string[] = [];
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

async function archive(entries: Parameters<typeof makeZip>[0]) {
  const dir = await realpath(await mkdtemp(path.join(tmpdir(), 'zip-skips-')));
  dirs.push(dir);
  const zip = path.join(dir, 'Sample.zip');
  await writeFile(zip, makeZip(entries));
  const out = path.join(dir, 'out');
  await mkdir(out);
  return { zip, out };
}

describe('a zip with a link or a taken name', () => {
  it('skips the link (never created) and imports the rest', async () => {
    const { zip, out } = await archive([
      { name: 'Chirp/src/main.rs', data: 'fn main() {}' },
      { name: 'Chirp/target', data: '/tmp/chirp-build', mode: S_IFLNK | 0o777, method: 0 },
      { name: 'Chirp/escape', data: '/etc/passwd', mode: S_IFLNK | 0o777, method: 0 },
      { name: 'Chirp/Cargo.toml', data: '[package]' },
    ]);
    const done = await extractZip(zip, out, DEFAULT_ZIP_LIMITS);
    expect(done).toMatchObject({ files: 2, skipped: 2 });
    expect(await readFile(path.join(out, 'Chirp/src/main.rs'), 'utf8')).toBe('fn main() {}');
    expect(await readFile(path.join(out, 'Chirp/Cargo.toml'), 'utf8')).toBe('[package]');
    // No link was made: nothing at its name, so nothing points out of the folder.
    await expect(lstat(path.join(out, 'Chirp/target'))).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(lstat(path.join(out, 'Chirp/escape'))).rejects.toMatchObject({ code: 'ENOENT' });
    const plan = planZip(await readZipEntries(zip), 1, DEFAULT_ZIP_LIMITS);
    expect(plan.skipped.map((each) => each.why)).toEqual(['a symbolic link', 'a symbolic link']);
  });

  it('writes the first of two same-named files and skips the second', async () => {
    const { zip, out } = await archive([
      { name: 'A.txt', data: '1' },
      { name: 'a.txt', data: '2' },
      { name: 'b.txt', data: 'b' },
    ]);
    expect(await extractZip(zip, out, DEFAULT_ZIP_LIMITS)).toMatchObject({ files: 2, skipped: 1 });
    expect(await readFile(path.join(out, 'A.txt'), 'utf8')).toBe('1');
    expect(await readFile(path.join(out, 'b.txt'), 'utf8')).toBe('b');
  });

  it('still refuses an entry that would land outside the folder, writing nothing', async () => {
    const { zip, out } = await archive([
      { name: 'ok.txt', data: 'x' },
      { name: '../evil.txt', data: 'x' },
    ]);
    await expect(extractZip(zip, out, DEFAULT_ZIP_LIMITS)).rejects.toMatchObject({ code: 'unsafe_archive' });
  });
});
