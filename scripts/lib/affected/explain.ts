/**
 * `affected --explain` (ledger A3.31): per merge, every gate check, whether it was selected and why, and for a check
 * that was not, what it reads that the change did not touch. The fleet board's Merge checks panel shows this
 * (src/api/contract/merge-checks.ts), and scripts/t2.sh keeps it with its plan (`explain.json`).
 */
import { LINT_PARTS } from '../../lint.ts';
import type { AffectedView, ShardSelection } from './shards.ts';
import { T3_ONLY } from './shards.ts';

/** Every gate check a merge may be owed, in t3.sh's order, with what it reads (said when it is not selected). */
export const MERGE_CHECKS: readonly { readonly name: string; readonly reads: string }[] = [
  { name: 'static-fast', reads: 'every file (format, brand, docs, secrets, identifiers)' },
  { name: 'static-types', reads: 'TypeScript sources and the tsconfigs' },
  ...LINT_PARTS.map((part) => ({
    name: `lint-${part.name}`,
    reads: `the code in its part (${part.name}), what it imports, and ESLint's own inputs`,
  })),
  { name: 'unit', reads: 'the node and unit tests whose imports reach a change' },
  { name: 'server', reads: 'the server tests whose imports reach a change' },
  { name: 'browser-chromium', reads: 'the browser tests whose imports reach a change' },
  { name: 'backend', reads: 'the conformance kit and the mock server' },
  { name: 'e2e-chromium-*', reads: 'the specs whose imports or area reach a change, or the boot path and the build' },
  { name: 'e2e-gallery-*', reads: 'the gallery spec' },
  { name: 'generators-*', reads: 'scripts/gen, the feature list and files holding a @gen anchor' },
  { name: 'capabilities-*', reads: 'the capability switches, or a group’s tests' },
  { name: 'bundles', reads: 'the app build and its size budgets' },
  { name: 'vitals', reads: 'the app build and the vitals lab' },
  { name: 'rebrand', reads: 'the brand, or a spec the rebrand run repeats' },
  { name: 'rust', reads: 'the cargo crates and the tool-host conformance' },
  { name: 'windows', reads: 'the tool host, ConPTY, Job Objects and Rust' },
  { name: 'secrets', reads: 'the new commits' },
];

export interface ExplainedCheck {
  readonly name: string;
  readonly selected: boolean;
  /** Selected: the changed files or rules that made it due. Not selected: what it reads, which the change left alone. */
  readonly reasons: readonly string[];
  /** For the test shards: how much of the suite runs (`all`, or a count of files, specs or groups). */
  readonly scope: string | null;
}

export interface MergeExplanation {
  readonly base: string;
  readonly rev: string;
  readonly changed: readonly string[];
  readonly checks: readonly ExplainedCheck[];
  /** Checks only the wave gate runs. */
  readonly waveOnly: readonly string[];
  /** Owed, but not a gate shard (they run in their own jobs). */
  readonly outsideGate: readonly string[];
}

const scopeOf = (name: string, selection: ShardSelection): string | null => {
  if (name === 'unit' && selection.unit !== null)
    return selection.unit.all ? 'all' : `${String(selection.unit.files.length)} files`;
  if ((name === 'e2e-chromium-*' || name === 'e2e-gallery-*') && selection.e2e !== null)
    return selection.e2e.all ? 'all' : `${String(selection.e2e.specs.length)} specs`;
  if (name === 'capabilities-*' && selection.capabilities !== null)
    return selection.capabilities.all ? 'all' : selection.capabilities.groups.join(', ');
  return null;
};

/** The tests a test shard runs, named (the first few, then a count): the reason a reader can check. */
function testsOf(name: string, result: Pick<AffectedView, 'vitest' | 'e2e'>, selection: ShardSelection): string[] {
  const named = (files: readonly string[]): string[] =>
    files.length === 0
      ? []
      : [`runs ${files.slice(0, 3).join(', ')}${files.length > 3 ? ` and ${String(files.length - 3)} more` : ''}`];
  if (name === 'unit' && selection.unit !== null && !selection.unit.all) return named(selection.unit.files);
  if (name === 'server' && !result.vitest.server.all) return named(result.vitest.server.files);
  if (name === 'browser-chromium' && !result.vitest.browser.all) return named(result.vitest.browser.files);
  if (name === 'e2e-chromium-*' && selection.e2e !== null && !selection.e2e.all) return named(selection.e2e.specs);
  return [];
}

export function explainMerge(
  base: string,
  rev: string,
  result: Pick<AffectedView, 'changed' | 'vitest' | 'e2e'>,
  selection: ShardSelection,
): MergeExplanation {
  const picked = new Map(
    selection.shards.map((shard) => [shard.name, [...shard.because, ...testsOf(shard.name, result, selection)]]),
  );
  const checks = MERGE_CHECKS.map(({ name, reads }): ExplainedCheck => {
    const because = picked.get(name);
    return because === undefined
      ? { name, selected: false, reasons: [`not reached: it reads ${reads}`], scope: null }
      : { name, selected: true, reasons: because, scope: scopeOf(name, selection) };
  });
  // A selected shard this table does not list is still shown, never dropped.
  for (const shard of selection.shards)
    if (!MERGE_CHECKS.some((check) => check.name === shard.name))
      checks.push({ name: shard.name, selected: true, reasons: shard.because, scope: null });
  return {
    base,
    rev,
    changed: result.changed,
    checks,
    waveOnly: [...T3_ONLY],
    outsideGate: selection.outsideT3.map((check) => check.name),
  };
}

/** The explanation in words (`affected --explain` without `--json`). */
export function explainText(explanation: MergeExplanation): string {
  const out = [
    `merge checks for ${explanation.base}..${explanation.rev} (${String(explanation.changed.length)} changed file(s)):`,
  ];
  for (const check of explanation.checks) {
    const scope = check.scope === null ? '' : ` [${check.scope}]`;
    const shown = check.reasons.slice(0, 4).join(', ');
    const more = check.reasons.length > 4 ? `, … ${String(check.reasons.length - 4)} more` : '';
    out.push(`  ${check.selected ? 'run ' : 'skip'} ${check.name.padEnd(18)}${scope} ${shown}${more}`);
  }
  out.push(`  wave gate only: ${explanation.waveOnly.join(', ')}`);
  if (explanation.outsideGate.length > 0) out.push(`  owed, not a gate shard: ${explanation.outsideGate.join(', ')}`);
  return out.join('\n');
}
