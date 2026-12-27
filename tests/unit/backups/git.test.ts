/**
 * Project backups (A4b.7), the git half with no database: a bundle of every ref (refs/cuck/* included), a clone from
 * it that reproduces every ref, and the comparison that catches a project changed after its bundle (the negative
 * control). Real git, in a scratch folder.
 */
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  compareWithBundle,
  createBundle,
  diffRefs,
  isRepository,
  refsOf,
} from '../../../server/features/backups/git.ts';
import { bundleId, bundleTime } from '../../../server/features/backups/ids.ts';

const ENV = {
  PATH: process.env['PATH'] ?? '/usr/bin:/bin',
  HOME: '/nonexistent',
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_AUTHOR_NAME: 't',
  GIT_AUTHOR_EMAIL: 't@example.com',
  GIT_COMMITTER_NAME: 't',
  GIT_COMMITTER_EMAIL: 't@example.com',
};
const sh = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, env: ENV, encoding: 'utf8' });

describe('backup git', () => {
  let scratch: string;
  let repo: string;

  beforeEach(async () => {
    scratch = await mkdtemp(path.join(tmpdir(), 'cc-backup-test-'));
    repo = path.join(scratch, 'project');
    execFileSync('git', ['init', '-q', '-b', 'main', repo], { env: ENV });
    await writeFile(path.join(repo, 'a.txt'), 'one\n');
    sh(repo, 'add', '.');
    sh(repo, 'commit', '-qm', 'one');
    sh(repo, 'branch', 'feature');
    sh(repo, 'tag', 'v1');
    // A checkpoint ref, the way the tool host keeps them (hidden from branches and tags).
    sh(repo, 'update-ref', 'refs/cuck/checkpoints/s1/1', 'HEAD');
  });
  afterEach(async () => {
    await rm(scratch, { recursive: true, force: true });
  });

  it('bundles every ref and a clone from the bundle reproduces them all', async () => {
    expect(await isRepository(repo)).toBe(true);
    const file = path.join(scratch, 'b.bundle');
    const count = await createBundle(repo, file);
    const refs = await refsOf(repo);
    expect([...refs.keys()].sort()).toEqual([
      'refs/cuck/checkpoints/s1/1',
      'refs/heads/feature',
      'refs/heads/main',
      'refs/tags/v1',
    ]);
    expect(count).toBe(refs.size);
    expect(await compareWithBundle(repo, file)).toEqual([]);
    // An independent clone (not the code under test) sees the same refs.
    const clone = path.join(scratch, 'clone.git');
    execFileSync('git', ['clone', '-q', '--mirror', file, clone], { env: ENV });
    expect(await refsOf(clone)).toEqual(refs);
  });

  it('NEGATIVE CONTROL: a project changed after its bundle is caught, ref by ref', async () => {
    const file = path.join(scratch, 'b.bundle');
    await createBundle(repo, file);
    await writeFile(path.join(repo, 'a.txt'), 'two\n');
    sh(repo, 'commit', '-qam', 'two');
    sh(repo, 'update-ref', 'refs/cuck/checkpoints/s1/2', 'HEAD');
    const differences = await compareWithBundle(repo, file);
    expect(differences.map((d) => d.ref)).toEqual(['refs/cuck/checkpoints/s1/2', 'refs/heads/main']);
    expect(differences.find((d) => d.ref === 'refs/cuck/checkpoints/s1/2')).toMatchObject({ bundle: null });
  });

  it('a folder that is not its own repository is not one', async () => {
    const plain = path.join(scratch, 'plain');
    execFileSync('mkdir', [plain]);
    expect(await isRepository(plain)).toBe(false);
    expect(await isRepository(path.join(repo, 'missing'))).toBe(false);
  });

  it('a damaged bundle cannot be restored', async () => {
    const file = path.join(scratch, 'bad.bundle');
    await writeFile(file, '# v2 git bundle\nnot really\n');
    await expect(compareWithBundle(repo, file)).rejects.toThrow();
  });
});

describe('diffRefs and bundle ids', () => {
  it('reports added, removed and moved refs', () => {
    const a = new Map([
      ['refs/heads/main', '1'],
      ['refs/heads/x', '2'],
    ]);
    const b = new Map([
      ['refs/heads/main', '3'],
      ['refs/tags/t', '4'],
    ]);
    expect(diffRefs(a, b)).toEqual([
      { ref: 'refs/heads/main', project: '1', bundle: '3' },
      { ref: 'refs/heads/x', project: '2', bundle: null },
      { ref: 'refs/tags/t', project: null, bundle: '4' },
    ]);
  });

  it('a bundle id is its time, round-trip, and sorts by time', () => {
    const at = new Date('2026-11-14T03:00:00.123Z');
    expect(bundleId(at)).toBe('20261114T030000123Z');
    expect(bundleTime(bundleId(at))?.toISOString()).toBe(at.toISOString());
    expect(bundleTime('nope')).toBeNull();
    expect(bundleId(new Date('2026-11-14T03:00:00.000Z')) < bundleId(new Date('2026-11-15T01:00:00.000Z'))).toBe(true);
  });
});
