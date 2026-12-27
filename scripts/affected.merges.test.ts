/**
 * Recorded merges of W2/W3 (the gate-speed measurement of 2026-11-16), replayed against their own commits: the shards
 * a merge is owed (scripts/lib/affected/shards.ts, what scripts/t2.sh runs), pinned, beside what the old path-glob t2
 * ran for the same change. The trees are read from git (scripts/lib/affected/git-tree.ts), so the selection is the
 * same whatever the working tree holds; a checkout without these commits (a check:generators copy) skips them.
 */
import { describe, expect, it } from 'vitest';
import { computeAffected } from './affected.ts';
import { changedBetween, hasCommit, treeAt } from './lib/affected/git-tree.ts';
import { selectShards, type ShardSelection } from './lib/affected/shards.ts';
import { REPO_ROOT } from './lib/paths.ts';

interface Recorded {
  readonly name: string;
  readonly base: string;
  readonly rev: string;
  /** What the old scripts/t2.sh selected (its --list at the same base and rev). */
  readonly old: readonly string[];
  readonly shards: readonly string[];
  readonly unit: 'all' | number | null;
  readonly e2e: 'all' | number | null;
  readonly capabilities: 'all' | readonly string[] | null;
}

const STATIC = ['static-fast', 'static-types'];
const LINT_ALL = ['lint-src', 'lint-packages', 'lint-server', 'lint-rest'];
const OLD_E2E = ['e2e-chromium-1', 'e2e-chromium-2', 'e2e-chromium-3', 'e2e-chromium-4'];

const MERGES: readonly Recorded[] = [
  {
    name: 'W3 round 2 batch 3 (230 files)',
    base: 'bb3fd125',
    rev: '14a6fef9',
    old: ['backend', 'browser-chromium', 'bundles', ...OLD_E2E, 'generators', 'secrets', 'server', 'static', 'unit'],
    shards: [
      ...STATIC,
      ...LINT_ALL,
      'unit',
      'server',
      'browser-chromium',
      'backend',
      'e2e-chromium-*',
      'e2e-gallery-*',
      'generators-*',
      'capabilities-*',
      'bundles',
      'vitals',
      'rebrand',
      'windows',
      'secrets',
    ],
    // Not every unit test any more: tests/setup/browser-deps.ts is the browser project's alone.
    unit: 893,
    e2e: 'all',
    capabilities: ['code'],
  },
  {
    name: 'W3 round 2 batch 4 (99 files)',
    base: '327abc12',
    rev: '1adbabde',
    old: ['backend', 'browser-chromium', 'bundles', ...OLD_E2E, 'secrets', 'server', 'static', 'unit'],
    shards: [
      ...STATIC,
      ...LINT_ALL,
      'unit',
      'server',
      'browser-chromium',
      'backend',
      'e2e-chromium-*',
      'e2e-gallery-*',
      'generators-*',
      'capabilities-*',
      'bundles',
      'vitals',
      'rebrand',
      'secrets',
    ],
    unit: 878,
    e2e: 'all',
    capabilities: ['code'],
  },
  {
    name: 'W3 round 3 start (239 files)',
    base: '748a8aaa',
    rev: 'a38e98a3',
    old: [
      'backend',
      'browser-chromium',
      'bundles',
      ...OLD_E2E,
      'generators',
      'rebrand',
      'rust',
      'secrets',
      'static',
      'unit',
      'windows',
    ],
    shards: [
      ...STATIC,
      ...LINT_ALL,
      'unit',
      'server',
      'browser-chromium',
      'backend',
      'e2e-chromium-*',
      'e2e-gallery-*',
      'generators-*',
      'capabilities-*',
      'bundles',
      'vitals',
      'rebrand',
      'rust',
      'windows',
      'secrets',
    ],
    unit: 'all',
    e2e: 'all',
    capabilities: ['apps', 'code', 'lab', 'plugins', 'threeD'],
  },
  {
    name: 'W2 brand default (38 files)',
    base: '304a3443',
    rev: 'a1c34fcf',
    old: ['backend', 'browser-chromium', 'bundles', ...OLD_E2E, 'rebrand', 'secrets', 'server', 'static', 'unit'],
    shards: [
      ...STATIC,
      ...LINT_ALL,
      'unit',
      'server',
      'browser-chromium',
      'e2e-chromium-*',
      'e2e-gallery-*',
      'bundles',
      'vitals',
      'rebrand',
      'windows',
      'secrets',
    ],
    unit: 850,
    e2e: 'all',
    capabilities: null,
  },
  {
    name: 'W2 cross-browser xb2 (17 files)',
    base: 'a1c34fcf',
    rev: '7afa9dd0',
    old: ['browser-chromium', 'bundles', ...OLD_E2E, 'secrets', 'static', 'unit'],
    shards: [
      ...STATIC,
      'lint-src',
      'lint-packages',
      'lint-rest',
      'unit',
      'server',
      'browser-chromium',
      'e2e-chromium-*',
      'e2e-gallery-*',
      'capabilities-*',
      'bundles',
      'vitals',
      'rebrand',
      'secrets',
    ],
    // vitest.config.ts itself changed: every vitest file, as before.
    unit: 'all',
    e2e: 'all',
    capabilities: ['apps', 'plugins', 'threeD'],
  },
];

/** Fix rounds, measured from the last gated commit (t2.sh --since) instead of the batch's base. */
const FIX_ROUNDS: readonly Recorded[] = [
  {
    name: 'W3 r2b3 fix round 4: one unit test (ce51a49)',
    base: 'e6fc596d',
    rev: 'ce51a496',
    // Re-gated from the batch's base bb3fd125, the old t2 ran 12 shards (52 machine-minutes) for this one file.
    old: ['backend', 'browser-chromium', 'bundles', ...OLD_E2E, 'generators', 'secrets', 'server', 'static', 'unit'],
    shards: [...STATIC, 'lint-rest', 'unit', 'capabilities-*', 'secrets'],
    unit: 1,
    e2e: null,
    capabilities: ['code'],
  },
  {
    name: 'W3 r3 fix round 4: two CLI tests (5f37985)',
    base: '9f2086f2',
    rev: '5f37985a',
    old: [
      'backend',
      'browser-chromium',
      'bundles',
      ...OLD_E2E,
      'generators',
      'rebrand',
      'rust',
      'secrets',
      'static',
      'unit',
      'windows',
    ],
    shards: [...STATIC, 'lint-packages', 'unit', 'secrets'],
    unit: 2,
    e2e: null,
    capabilities: null,
  },
];

function select(base: string, rev: string): ShardSelection {
  const tree = treeAt(REPO_ROOT, rev);
  const changed = changedBetween(REPO_ROOT, base, rev);
  return selectShards(computeAffected({ root: REPO_ROOT, files: tree.files, changed, read: tree.read }));
}

const summarise = (selection: ShardSelection) => ({
  shards: selection.shards.map((shard) => shard.name),
  unit: selection.unit === null ? null : selection.unit.all ? 'all' : selection.unit.files.length,
  e2e: selection.e2e === null ? null : selection.e2e.all ? 'all' : selection.e2e.specs.length,
  capabilities:
    selection.capabilities === null ? null : selection.capabilities.all ? 'all' : selection.capabilities.groups,
});

const held = [...MERGES, ...FIX_ROUNDS].every(
  (merge) => hasCommit(REPO_ROOT, merge.base) && hasCommit(REPO_ROOT, merge.rev),
);

describe.skipIf(!held)('affected: recorded merges', () => {
  for (const merge of [...MERGES, ...FIX_ROUNDS]) {
    it(
      merge.name,
      () => {
        const got = summarise(select(merge.base, merge.rev));
        expect(got).toEqual({
          shards: merge.shards,
          unit: merge.unit,
          e2e: merge.e2e,
          capabilities: merge.capabilities,
        });
      },
      120_000,
    );
  }

  it('a fix round re-gated from the last gated commit selects far less than the batch again', () => {
    for (const round of FIX_ROUNDS) {
      expect(round.shards.length).toBeLessThan(round.old.length);
      expect(round.shards).not.toContain('e2e-chromium-*');
      expect(round.shards).not.toContain('generators-*');
    }
  });
});
