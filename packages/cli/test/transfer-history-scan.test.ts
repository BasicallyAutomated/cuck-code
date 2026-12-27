/**
 * The transfer's history scan (devices D14) reads every commit the bundle carries: a detached HEAD's own commits (the
 * bundle is `HEAD --branches --tags`), and a merge's own diff (a line added in a conflict's resolution is in no other
 * patch). Each case's secret lives ONLY there, so a scan that misses it finds nothing and history would be kept.
 */
import { mkdtemp, realpath, rm, unlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { scanHistory } from '../src/transfer/git-history.ts';
import { FAKE_TOKEN, gitIn } from './fixtures/nested-game.ts';

const made: string[] = [];
afterEach(async () => {
  for (const dir of made.splice(0)) await rm(dir, { recursive: true, force: true });
});

async function repo(): Promise<string> {
  const dir = await realpath(await mkdtemp(path.join(os.tmpdir(), 'cc-history-scan-')));
  made.push(dir);
  gitIn(dir, 'init', '-q', '-b', 'main');
  await writeFile(path.join(dir, 'README.md'), '# repo\n');
  gitIn(dir, 'add', '-A');
  gitIn(dir, 'commit', '-q', '-m', 'chore: start');
  return dir;
}

describe('the transfer history scan (D14)', () => {
  it('scans the commits of a detached HEAD, which the bundle carries', async () => {
    const dir = await repo();
    gitIn(dir, 'checkout', '-q', '--detach');
    await writeFile(path.join(dir, 'keys.txt'), `GITHUB_TOKEN=${FAKE_TOKEN}\n`);
    gitIn(dir, 'add', '-A');
    gitIn(dir, 'commit', '-q', '-m', 'chore: keys');
    const secret = gitIn(dir, 'rev-parse', 'HEAD').trim();
    await unlink(path.join(dir, 'keys.txt'));
    gitIn(dir, 'add', '-A');
    gitIn(dir, 'commit', '-q', '-m', 'chore: no keys');
    const found = await scanHistory(dir);
    expect(found.map((hit) => [hit.commit, hit.path])).toContainEqual([secret, 'keys.txt']);
  });

  it('scans what a merge itself adds (a conflict resolved with a secret)', async () => {
    const dir = await repo();
    await writeFile(path.join(dir, 'prod.env.txt'), 'MODE=base\n');
    gitIn(dir, 'add', '-A');
    gitIn(dir, 'commit', '-q', '-m', 'chore: config');
    gitIn(dir, 'checkout', '-q', '-b', 'side');
    await writeFile(path.join(dir, 'prod.env.txt'), 'MODE=side\n');
    gitIn(dir, 'commit', '-q', '-am', 'chore: side');
    gitIn(dir, 'checkout', '-q', 'main');
    await writeFile(path.join(dir, 'prod.env.txt'), 'MODE=main\n');
    gitIn(dir, 'commit', '-q', '-am', 'chore: main');
    try {
      gitIn(dir, 'merge', '-q', 'side');
    } catch {
      // the conflict, resolved by hand with a line neither side had
    }
    await writeFile(path.join(dir, 'prod.env.txt'), `MODE=both\nGITHUB_TOKEN=${FAKE_TOKEN}\n`);
    gitIn(dir, 'add', '-A');
    gitIn(dir, 'commit', '-q', '-m', 'chore: merge side');
    const merge = gitIn(dir, 'rev-parse', 'HEAD').trim();
    const found = await scanHistory(dir);
    expect(found.map((hit) => [hit.commit, hit.path])).toContainEqual([merge, 'prod.env.txt']);
  });
});
