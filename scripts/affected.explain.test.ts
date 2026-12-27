/**
 * A3.31, merge checks with their reasons (scripts/lib/affected/explain.ts, `affected --explain`): for recorded merges,
 * every gate check selected or not and why; and the shard map's probes, each a changed file that must select its shard
 * through one input of the map. Removing that input (the mutant) drops the shard, and the probe's own check catches it.
 */
import { describe, expect, it } from 'vitest';
import { computeAffected, type InputMaps } from './affected.ts';
import { changedBetween, hasCommit, treeAt } from './lib/affected/git-tree.ts';
import { explainMerge, MERGE_CHECKS } from './lib/affected/explain.ts';
import { BUNDLE_INPUTS, CHECK_RULES, GENERATOR_INPUTS, REBRAND_INPUTS, VITALS_INPUTS } from './lib/affected/rules.ts';
import { selectShards } from './lib/affected/shards.ts';
import { REPO_ROOT } from './lib/paths.ts';

function explain(base: string, rev: string) {
  const tree = treeAt(REPO_ROOT, rev);
  const changed = changedBetween(REPO_ROOT, base, rev);
  const result = computeAffected({ root: REPO_ROOT, files: tree.files, changed, read: tree.read });
  return explainMerge(base, rev, result, selectShards(result));
}

const RECORDED = [
  { base: 'e6fc596d', rev: 'ce51a496' },
  { base: '7a0dc437', rev: 'c48059d7' },
] as const;
const held = RECORDED.every((m) => hasCommit(REPO_ROOT, m.base) && hasCommit(REPO_ROOT, m.rev));

describe.skipIf(!held)('affected --explain: recorded merges', () => {
  it('a one-test fix round: what runs, the test it runs, and why the rest is skipped', () => {
    const got = explain('e6fc596d', 'ce51a496');
    const run = got.checks.filter((c) => c.selected).map((c) => c.name);
    expect(run).toEqual(['static-fast', 'static-types', 'lint-rest', 'unit', 'capabilities-*', 'secrets']);
    const unit = got.checks.find((c) => c.name === 'unit');
    expect(unit?.scope).toBe('1 files');
    expect(unit?.reasons).toContain('runs tests/unit/features/code/extensions.test.tsx');
    expect(got.checks.find((c) => c.name === 'capabilities-*')).toMatchObject({
      scope: 'code',
      reasons: ['group code'],
    });
    expect(got.checks.find((c) => c.name === 'lint-rest')?.reasons).toEqual([
      'tests/unit/features/code/extensions.test.tsx',
    ]);
    for (const skipped of got.checks.filter((c) => !c.selected))
      expect(skipped.reasons[0]).toMatch(/^not reached: it reads /);
    expect(got.waveOnly).toContain('e2e-cross-*');
  }, 120_000);

  it('a two-file CLI change: the shards it reaches are named, the server shard is among them, the server tests import the CLI worker code', () => {
    const got = explain('7a0dc437', 'c48059d7');
    expect(got.changed).toHaveLength(2);
    const run = got.checks.filter((c) => c.selected).map((c) => c.name);
    expect(run).toEqual(['static-fast', 'static-types', 'lint-packages', 'unit', 'server', 'secrets']);
    expect(got.checks.find((c) => c.name === 'lint-packages')?.reasons).toEqual([
      'packages/cli/src/auth.ts',
      'packages/cli/test/browser.test.ts',
    ]);
    expect(got.checks.find((c) => c.name === 'server')?.selected).toBe(true);
  }, 120_000);

  it('lists every check the gate has, each once', () => {
    const names = MERGE_CHECKS.map((c) => c.name);
    expect(new Set(names).size).toBe(names.length);
  });
});

/** A probe: changing `file` must select `shard`, through `glob` in the map `map` (a check rule's, or a named list). */
interface Probe {
  readonly file: string;
  readonly shard: string;
  readonly map: keyof InputMaps;
  readonly rule?: string;
  readonly glob: string;
}

const PROBES: readonly Probe[] = [
  {
    file: 'scripts/check-backend/kit.ts',
    shard: 'backend',
    map: 'checkRules',
    rule: 'check:backend',
    glob: 'scripts/check-backend/**',
  },
  {
    file: 'packages/tool-host/conformance/x.ts',
    shard: 'rust',
    map: 'checkRules',
    rule: 'conformance:rust',
    glob: 'packages/tool-host/**',
  },
  {
    file: 'scripts/check-thread-boundaries.ts',
    shard: 'bundles',
    map: 'bundleInputs',
    glob: 'scripts/check-thread-boundaries.ts',
  },
  { file: 'tests/vitals/lab.ts', shard: 'vitals', map: 'vitalsInputs', glob: 'tests/vitals/**' },
  {
    file: 'tests/fixtures/brands/acme/brand.json',
    shard: 'rebrand',
    map: 'rebrandInputs',
    glob: 'tests/fixtures/brands/**',
  },
  { file: 'scripts/gen/new-thing.ts', shard: 'generators-*', map: 'generatorInputs', glob: 'scripts/gen/**' },
];

/** The shards a change of `file` alone selects, over a tree holding nothing else, with `maps`. */
function shardsFor(file: string, maps: Partial<InputMaps> = {}): string[] {
  const files = ['package.json', file];
  const read = (f: string): string | null => (f === 'package.json' ? '{}' : f === file ? 'export {};' : null);
  return selectShards(computeAffected({ root: '/probe', files, changed: [file], read, maps })).shards.map(
    (s) => s.name,
  );
}

/** The probe's check: the shard is selected. */
function assertProbe(probe: Probe, maps: Partial<InputMaps> = {}): void {
  const shards = shardsFor(probe.file, maps);
  if (!shards.includes(probe.shard))
    throw new Error(`${probe.file} no longer selects ${probe.shard} (got ${shards.join(', ')})`);
}

/** The mutant: `probe.glob` removed from its map. */
function without(probe: Probe): Partial<InputMaps> {
  if (probe.map === 'checkRules')
    return {
      checkRules: CHECK_RULES.map((rule) =>
        rule.name === probe.rule ? { ...rule, inputs: rule.inputs.filter((glob) => glob !== probe.glob) } : rule,
      ),
    };
  const lists: Omit<InputMaps, 'checkRules'> = {
    generatorInputs: GENERATOR_INPUTS,
    bundleInputs: BUNDLE_INPUTS,
    vitalsInputs: VITALS_INPUTS,
    rebrandInputs: REBRAND_INPUTS,
  };
  return { [probe.map]: lists[probe.map].filter((glob) => glob !== probe.glob) };
}

describe('the shard map: probes and their mutants', () => {
  for (const probe of PROBES) {
    it(`${probe.file} selects ${probe.shard}`, () => {
      expect(() => {
        assertProbe(probe);
      }).not.toThrow();
    });
    it(`drops ${probe.glob} from ${probe.rule ?? probe.map}: the probe catches it`, () => {
      expect(() => {
        assertProbe(probe, without(probe));
      }).toThrow(`no longer selects ${probe.shard}`);
    });
  }
});
