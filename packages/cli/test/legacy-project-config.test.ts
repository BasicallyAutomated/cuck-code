/**
 * L.14: a repository outside the projects root that kept its settings in an older data folder
 * (`<repo>/.cuck/config.json`) has them read and migrated once into the project folder of today.
 *
 *  1. the old file's keys are read (the settings answer them) and the new `<repo>/<PROJECT_DIR>/config.json` holds them;
 *  2. the old file is renamed `config.json.migrated` (nothing deleted), so a second load changes nothing;
 *  3. a new file already there wins and the old one is left alone (negative control: never overwritten);
 *  4. a file that is not a JSON object is left alone.
 */
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { legacyDataFolders } from '../../../server/features/project-folders/legacy-folders.ts';
import { PROJECT_DIR } from '../src/brand.ts';
import { loadConfig, MIGRATED_SUFFIX, migrateLegacyProjectConfig } from '../src/config.ts';
import { cliPaths } from '../src/paths.ts';

const temps: string[] = [];
afterAll(async () => {
  for (const dir of temps) await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

const OLD = legacyDataFolders(PROJECT_DIR)[0] ?? '.app';

async function repo() {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'legacy-config-'));
  temps.push(dir);
  const root = path.join(dir, 'repo');
  await mkdir(root, { recursive: true });
  const env = { HOME: dir, PATH: process.env['PATH'] };
  return { root, paths: cliPaths(env, 'linux', dir), env };
}

describe('a repository’s old settings folder', () => {
  it('is read once into the project folder of today, and the old file is kept as .migrated', async () => {
    const { root, paths, env } = await repo();
    const old = path.join(root, OLD, 'config.json');
    await mkdir(path.dirname(old), { recursive: true });
    await writeFile(old, JSON.stringify({ testCommand: 'make check' }));
    expect(await migrateLegacyProjectConfig(paths, root)).toBe(OLD);
    const target = paths.projectConfig(root);
    expect(JSON.parse(await readFile(target, 'utf8'))).toEqual({ testCommand: 'make check' });
    expect(existsSync(old)).toBe(false);
    expect(existsSync(`${old}${MIGRATED_SUFFIX}`)).toBe(true);
    // Once: a second look finds nothing, and the settings load.
    expect(await migrateLegacyProjectConfig(paths, root)).toBeNull();
    await loadConfig(paths, root, env);
    expect(JSON.parse(await readFile(target, 'utf8'))).toEqual({ testCommand: 'make check' });
  });

  it('never overwrites a project file that is already there; ignores a file that is not an object', async () => {
    const { root, paths } = await repo();
    const old = path.join(root, OLD, 'config.json');
    const target = paths.projectConfig(root);
    await mkdir(path.dirname(old), { recursive: true });
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(old, JSON.stringify({ a: 1 }));
    await writeFile(target, JSON.stringify({ b: 2 }));
    expect(await migrateLegacyProjectConfig(paths, root)).toBeNull();
    expect(JSON.parse(await readFile(target, 'utf8'))).toEqual({ b: 2 });
    expect(existsSync(old)).toBe(true);

    const other = await repo();
    const bad = path.join(other.root, OLD, 'config.json');
    await mkdir(path.dirname(bad), { recursive: true });
    await writeFile(bad, '[1,2]');
    expect(await migrateLegacyProjectConfig(other.paths, other.root)).toBeNull();
    expect(existsSync(bad)).toBe(true);
  });
});
