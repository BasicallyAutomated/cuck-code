/**
 * The transfer files of sync and collect (A3.5): a planted symlink — as a folder on the way or as the file itself —
 * is never followed, a new file never replaces an existing one, and a file is only ever the one asked for.
 */
import { mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { confinedDir, openConfined, TransferFileRefused } from './transfer-file.ts';

/** Any dot-folder at the root: confinement is the same for whatever folder a host's brand names. */
const DATA = '.fixture-data';
const made: string[] = [];
afterEach(async () => {
  await Promise.all(made.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});
async function temp(): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), 'cc-transfer-file-'));
  made.push(dir);
  return dir;
}

describe('transfer files', () => {
  it('makes the folders it is given and opens files only inside them', async () => {
    const root = await temp();
    const dir = await confinedDir(root, [DATA, 'sync']);
    expect(dir.endsWith(path.join(DATA, 'sync'))).toBe(true);
    const created = await openConfined(dir, 'a.bundle', 'create');
    await created.write('one');
    await created.close();
    const appended = await openConfined(dir, 'a.bundle', 'append');
    await appended.write('two');
    await appended.close();
    expect(await readFile(path.join(dir, 'a.bundle'), 'utf8')).toBe('onetwo');
    await expect(openConfined(dir, 'a.bundle', 'create')).rejects.toMatchObject({ code: 'EEXIST' });
    await expect(openConfined(dir, '../a.bundle', 'read')).rejects.toBeInstanceOf(TransferFileRefused);
  });

  it('a symlinked folder on the way is refused, and nothing is made where it points', async () => {
    const root = await temp();
    const outside = await temp();
    await symlink(outside, path.join(root, DATA));
    await expect(confinedDir(root, [DATA, 'sync'])).rejects.toBeInstanceOf(TransferFileRefused);
    expect(await readdir(outside)).toEqual([]);
  });

  it('a symlink as the file itself is never followed, for reading or writing', async () => {
    const root = await temp();
    const outside = await temp();
    const dir = await confinedDir(root, ['collect']);
    await writeFile(path.join(outside, 'id_ed25519'), 'secret');
    await symlink(path.join(outside, 'id_ed25519'), path.join(dir, 'b.bundle'));
    await expect(openConfined(dir, 'b.bundle', 'read')).rejects.toMatchObject({ code: 'ELOOP' });
    await expect(openConfined(dir, 'b.bundle', 'append')).rejects.toMatchObject({ code: 'ELOOP' });
    expect(await readFile(path.join(outside, 'id_ed25519'), 'utf8')).toBe('secret');
  });

  it('a folder swapped for a symlink after it was checked is caught by the opened file’s own path', async () => {
    const root = await temp();
    const outside = await temp();
    const dir = await confinedDir(root, ['collect']);
    await writeFile(path.join(outside, 'c.bundle'), 'not yours');
    await rm(dir, { recursive: true });
    await symlink(outside, dir);
    await expect(openConfined(dir, 'c.bundle', 'read')).rejects.toBeInstanceOf(TransferFileRefused);
  });
});
