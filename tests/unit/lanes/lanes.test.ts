/**
 * Lanes, the merge queue and agents talking (A2.21, A2.23): path-claim overlap rules, the limits and cleanup, and
 * verify-lanes' six checks run against the real code (scripts/verify/lanes.ts also runs their mutants).
 */
import { existsSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { claimCovers, claimsOverlap } from '../../../server/features/lanes/claims.ts';
import { LaneError } from '../../../server/features/lanes/service.ts';
import { CHECKS } from '../../../scripts/verify/lib/lanes-checks.ts';
import { makeWorld, PROJECT, type World } from '../../../scripts/verify/lib/lanes-fixture.ts';

describe('path claims', () => {
  it.each([
    ['src/auth/', 'src/auth/login.ts', true],
    ['src/auth/', 'src/authz.ts', false],
    ['src/a.ts', 'src/a.ts', true],
    ['src/a.ts', 'src/b.ts', false],
    ['src/**/*.test.ts', 'src/x/y.test.ts', true],
    ['src/**/*.test.ts', 'docs/', false],
    ['src/**/*.ts', 'src/auth/', true],
    ['*.md', 'docs/README.md', true],
    ['lib/*.js', 'src/*.js', false],
  ])('%s and %s overlap: %s', (a, b, overlap) => {
    expect(claimsOverlap(a, b)).toBe(overlap);
    expect(claimsOverlap(b, a)).toBe(overlap);
  });

  it('covers a file under a folder or a glob', () => {
    expect(claimCovers('src/auth/', 'src/auth/x.ts')).toBe(true);
    expect(claimCovers('*.test.mjs', 'src/a.test.mjs')).toBe(true);
    expect(claimCovers('src/a.ts', 'src/a.tsx')).toBe(false);
  });
});

describe('lanes', () => {
  let world: World | null = null;
  afterEach(async () => {
    await world?.dispose();
    world = null;
  });

  const open = (w: World, branch: string, openedBy: string | null) =>
    w.lanes.open({ projectId: PROJECT, title: branch, branch, claims: [], mode: 'ask', workers: [], openedBy });

  it('refuses a lane past the per-session limit, and cleans a finished lane’s tree but keeps its branch', async () => {
    world = await makeWorld();
    for (let n = 0; n < 4; n += 1) await open(world, `lane/s${String(n)}`, 's1');
    await expect(open(world, 'lane/s4', 's1')).rejects.toBeInstanceOf(LaneError);
    const other = await open(world, 'lane/other', 's2');
    expect(existsSync(other.lane.tree.path)).toBe(true);
    await world.lanes.abandon(other.lane.id);
    expect(await world.lanes.cleanup(PROJECT)).toEqual([other.lane.id]);
    expect(existsSync(other.lane.tree.path)).toBe(false);
    expect(await world.git.resolve('lane/other')).not.toBeNull();
    const view = await world.lanes.list(PROJECT);
    expect(view.find((lane) => lane.id === other.lane.id)).toMatchObject({ status: 'abandoned', ahead: 0, behind: 0 });
    expect(await world.lanes.needsIntegrator(PROJECT)).toBe(true);
  });

  it('refuses past the per-project limit', async () => {
    world = await makeWorld();
    for (let n = 0; n < 12; n += 1) await open(world, `lane/p${String(n)}`, null);
    await expect(open(world, 'lane/p12', null)).rejects.toMatchObject({ code: 'limit' });
  });
});

describe('verify-lanes, against the real code', () => {
  it.each(Object.keys(CHECKS) as (keyof typeof CHECKS)[])(
    '%s',
    async (name) => {
      await CHECKS[name]();
    },
    60_000,
  );
});
