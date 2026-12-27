/**
 * A3.31, the gate's shard budgets (scripts/lib/affected/budget.ts): no T3 shard's recorded time, after the plan's
 * split, is over its budget (about 10 minutes; the unsliceable ones carry their own with a reason). Today's recorded
 * durations hold; a planted 15-minute slice turns the raw record red, the splitter splits its family until it is green
 * again, and scripts/t3.sh lists the split; a planted 15-minute shard that cannot be sliced stays red.
 */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import {
  BUDGET_EXCEPTIONS,
  familyOf,
  overAsRecorded,
  planShards,
  SHARD_BUDGET_S,
  type ShardEstimate,
} from './lib/affected/budget.ts';
import { KNOWN_SINGLES, recordDurations, type RecordedDurations } from './lib/affected/durations.ts';
import { DURATIONS_FILE, readDurations } from './lib/affected/shard-plan.ts';
import { REPO_ROOT } from './lib/paths.ts';

/** The slowest-shard check: throws naming every shard over its budget once the plan has split what it can. */
function assertWithinBudget(recorded: RecordedDurations): void {
  const over = planShards(recorded).over;
  if (over.length > 0)
    throw new Error(
      `over budget: ${over.map((e: ShardEstimate) => `${e.shard} ${String(e.estimateS)} s of ${String(e.budgetS)} s`).join(', ')}`,
    );
}

const today = readDurations(DURATIONS_FILE);
const planted = (shard: string, seconds: number, slices?: number): RecordedDurations => ({
  ...today,
  shards: { ...today.shards, [shard]: { seconds, runs: 3, ...(slices === undefined ? {} : { slices }) } },
});

const dirs: string[] = [];
afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

describe('gate shard budgets', () => {
  it('today’s recorded durations: every shard within its budget after the plan', () => {
    expect(Object.keys(today.shards).length).toBeGreaterThan(20);
    expect(() => {
      assertWithinBudget(today);
    }).not.toThrow();
    for (const name of Object.keys(today.shards)) expect(familyOf(name) !== null || KNOWN_SINGLES.has(name)).toBe(true);
    for (const exception of Object.values(BUDGET_EXCEPTIONS)) expect(exception.why.length).toBeGreaterThan(20);
  });

  it('a planted 15-minute slice: red as recorded, and the splitter splits its family until it is green', () => {
    const fifteen = planted('e2e-chromium-2', 900, 4);
    expect(overAsRecorded(fifteen).map((e) => e.shard)).toContain('e2e-chromium-2');
    const plan = planShards(fifteen);
    expect(plan.counts.E2E_SHARDS).toBe(Math.ceil((900 * 4) / SHARD_BUDGET_S));
    expect(plan.splits.find((s) => s.family === 'e2e-chromium')?.why).toMatch(/e2e-chromium-2 took 900 s at 4/);
    expect(() => {
      assertWithinBudget(fifteen);
    }).not.toThrow();
  });

  it('a planted 15-minute shard that cannot be sliced stays red, named', () => {
    expect(() => {
      assertWithinBudget(planted('secrets', 900));
    }).toThrow(/over budget: secrets 900 s of 600 s/);
  });

  it('a family at its most slices stays red rather than splitting without end', () => {
    expect(() => {
      assertWithinBudget(planted('unit', 600 * 9, 1));
    }).toThrow(/unit-\* 675 s of 600 s/);
  });

  // t3.sh gates a commit, so it needs one: a tree that is not a git checkout (check:generators' copies) or has no
  // commit has none, and the plan's split itself is checked above.
  const inGit = spawnSync('git', ['rev-parse', '--verify', '-q', 'HEAD'], { cwd: REPO_ROOT }).status === 0;
  it.skipIf(!inGit)(
    't3.sh takes the split from the plan (and only whole numbers for its five counts)',
    () => {
      const dir = mkdtempSync(path.join(tmpdir(), 't3-plan-'));
      dirs.push(dir);
      const file = path.join(dir, 'durations.json');
      writeFileSync(file, JSON.stringify(planted('e2e-chromium-2', 900, 4)));
      const run = spawnSync('bash', [path.join(REPO_ROOT, 'scripts/t3.sh'), '--list'], {
        cwd: REPO_ROOT,
        encoding: 'utf8',
        env: { ...process.env, T3_ROOT: dir, T3_DURATIONS: file, T3_NODE: process.execPath },
      });
      expect(run.status).toBe(0);
      expect(run.stdout).toMatch(/^e2e-chromium-6 /m);
      expect(run.stdout).not.toMatch(/^e2e-chromium-7 /m);
      expect(run.stdout).toMatch(/SPLIT: CAP_SHARDS=\d+ GEN_ALONE_SHARDS=\d+ E2E_SHARDS=6 /);
    },
    60_000,
  );
});

describe('recording the durations', () => {
  const row = (name: string, secs: number, folder: string, result = 'PASS', day = '20261116') => ({
    id: `rq-${day}-120000-1-abcd`,
    name,
    tier: 'T3',
    result,
    secs,
    cwd: `/root/t3/${folder}/${name.split(':').pop() ?? name}`,
  });

  it('keeps passing runs, takes the median, and reads a family’s slice count from its fullest gate', () => {
    const rows = [
      ...Array.from({ length: 8 }, (_, i) => row(`t3:capabilities-${String(i + 1)}`, 100 + i, 'aaa')),
      row('t3:capabilities-3', 300, 'bbb'),
      row('bcc2:capabilities-3', 500, 'ccc'),
      row('t3:capabilities-3', 9000, 'ddd', 'FAIL'),
      row('t3:capabilities-3', 0, 'eee'),
      row('t3:secrets', 11, 'aaa'),
      row('t3:other-thing', 50, 'aaa'),
    ];
    const known = (name: string): boolean => familyOf(name) !== null || KNOWN_SINGLES.has(name);
    const got = recordDurations(rows, known);
    // The re-run folders hold one slice each, named nothing: the count is still 8, from the full gate, and their
    // times (measured under an unknown count) are left out.
    expect(got['capabilities-3']).toEqual({ seconds: 102, runs: 1, slices: 8 });
    // A slice count in the name is taken as it is, and the newest named count wins.
    const named = recordDurations(
      [...rows, row('t3:capabilities-3/11', 400, 'fff'), row('t3:capabilities-3/11', 420, 'ggg')],
      known,
    );
    expect(named['capabilities-3']).toEqual({ seconds: 410, runs: 2, slices: 11 });
    expect(got['secrets']).toEqual({ seconds: 11, runs: 1 });
    expect(got['other-thing']).toBeUndefined();
    expect(recordDurations(rows, known, { since: '2026-11-17' })).toEqual({});
  });
});
