/**
 * The T3 shards (scripts/t3.sh, docs/ci-shards.md) a change is owed at a merge, read off `affected`'s map: a shard is
 * selected only when the change reaches what it checks. scripts/t2.sh runs exactly this selection.
 *
 * Safe by default: every rule selects on the inputs `affected` already treats as the check's (the vitest and
 * Playwright import graphs, CHECK_RULES, the crates), and a shard whose inputs are unknown to it is selected on any
 * change (`static-fast`, `secrets`). A missed check is worse than a slow one.
 *
 * Shards T3 runs and a merge does not (the cross-browser and visual runs, the Windows JS shards) are listed in
 * T3_ONLY; they are not selected here, as before (docs/ci-shards.md § The merge gate).
 */
import path from 'node:path';
import { LINT_PARTS, partOf } from '../../lint.ts';
import { closure, type EdgeKind, type Graph } from './graph.ts';

/** The spec the gallery shards run (t3.sh splits it by describe, apart from the spec groups). */
export const GALLERY_SPEC = 'tests/e2e/gallery/gallery.spec.ts';

/** The flaky-test quarantine and its gate: a changed entry can change what the gated test shards excuse. */
export const QUARANTINE_INPUTS = [
  'scripts/flaky-quarantine.json',
  'scripts/flaky-quarantine.ts',
  'scripts/flaky-gate.sh',
  'scripts/lib/flaky.ts',
  'scripts/lib/flaky-report.ts',
] as const;

/** ESLint's own inputs beyond the linted files: a change here can change any part's result. */
export const LINT_GLOBAL = [
  'eslint.config.js',
  'tools/eslint-plugin-local/**',
  'package.json',
  '**/package.json',
  'pnpm-lock.yaml',
  'pnpm-workspace.yaml',
  'patches/**',
  'tsconfig*.json',
  '**/tsconfig*.json',
  // Ambient declarations reach the type-aware rules through a tsconfig's `include`, not through an import.
  '**/*.d.ts',
  'scripts/lint.ts',
] as const;

/** A type-aware rule reads the types of everything a file imports, types included (not files read as text). */
const LINT_EDGES: ReadonlySet<EdgeKind> = new Set(['static', 'dynamic', 'type']);
/** What ESLint lints (eslint.config.js CODE). */
const LINTED = /\.(?:ts|tsx|mts|cts|js|jsx|mjs|cjs)$/;

const matches = (file: string, globs: readonly string[]): boolean =>
  globs.some((glob) => path.posix.matchesGlob(file, glob));

/**
 * The lint parts (scripts/lint.ts) a change reaches: the part each changed file is in, and the part of every file
 * whose imports (types included) reach it; every part for ESLint's own inputs.
 */
export function selectLintParts(graph: Graph, changed: readonly string[]): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  const add = (part: string, why: string): void => {
    const list = (out[part] ??= []);
    if (!list.includes(why)) list.push(why);
  };
  const global = changed.filter((file) => matches(file, LINT_GLOBAL));
  if (global.length > 0) {
    for (const part of LINT_PARTS) for (const file of global) add(part.name, file);
    return out;
  }
  for (const file of changed) {
    for (const reached of closure([file], graph.importers, LINT_EDGES, true))
      if (LINTED.test(reached)) add(partOf(reached), file);
  }
  return out;
}

/** The parts of `affected`'s result this module reads (scripts/affected.ts AffectedResult). */
export interface AffectedView {
  readonly changed: readonly string[];
  readonly vitest: Readonly<
    Record<'node' | 'unit' | 'server' | 'browser', { readonly all: boolean; readonly files: readonly string[] }>
  >;
  readonly e2e: { readonly all: boolean; readonly files: readonly string[] };
  readonly checks: readonly { readonly name: string; readonly command: string; readonly because: readonly string[] }[];
  readonly crates: readonly string[];
  readonly platforms: { readonly windows: { readonly needed: boolean; readonly because: readonly string[] } };
  readonly lintParts: Readonly<Record<string, readonly string[]>>;
}

export interface PickedShard {
  /** A t3 shard name, or a family ending in `-*` (every shard of it). */
  readonly name: string;
  readonly because: readonly string[];
}

export interface ShardSelection {
  readonly shards: readonly PickedShard[];
  /** The node + unit test files the `unit` shard runs (all = `pnpm test`). */
  readonly unit: { readonly all: boolean; readonly files: readonly string[] } | null;
  /** The Playwright specs the host Chromium shards run (all = every spec, the gallery shards included). */
  readonly e2e: { readonly all: boolean; readonly specs: readonly string[] } | null;
  /** The capability flips: every switch, or the groups whose tests changed (`--only <group>`). */
  readonly capabilities: { readonly all: boolean; readonly groups: readonly string[] } | null;
  /** Checks `affected` selected that no T3 shard runs (they run in their own jobs: docs/ci.md). */
  readonly outsideT3: readonly { readonly name: string; readonly command: string }[];
}

/** Shards the merge gate never selects: T3 runs them once per wave (docs/ci-shards.md § The merge gate). */
export const T3_ONLY = [
  'e2e-cross-*',
  'e2e-cross-gallery-*',
  'e2e-visual',
  'browser-cross',
  'win-tool-host',
  'win-cli',
  'win-server-code',
] as const;

/** The static shards that are steps of check:static besides typecheck and lint (t3.sh STATIC_FAST). */
const STATIC_FAST_CHECKS = new Set([
  'lint:css',
  'format:check',
  'brand:check',
  'check:crates',
  'check:licenses',
  'check:docs',
  'check:icons',
  'check:locales',
  'check:openapi',
  'check:secrets',
  'check:private-infra',
  'identifiers',
]);
/** The rust shard runs conformance:rust (docker/run.sh rust-check); these two have jobs of their own. */
const OUTSIDE_T3 = new Set(['check:containers', 'supply-chain']);

export function selectShards(result: AffectedView): ShardSelection {
  const picked = new Map<string, string[]>();
  const pick = (name: string, because: readonly string[]): void => {
    if (because.length === 0) return;
    const list = picked.get(name) ?? [];
    for (const why of because) if (!list.includes(why)) list.push(why);
    picked.set(name, list);
  };
  const check = (name: string): readonly string[] => result.checks.find((c) => c.name === name)?.because ?? [];
  const { changed } = result;
  if (changed.length === 0) return { shards: [], unit: null, e2e: null, capabilities: null, outsideT3: [] };

  // ── static, as its shards (t3.sh) ──
  // static-fast holds steps whose inputs are "any file" (format, brand, docs, secrets, identifiers), so any change.
  pick('static-fast', [
    ...result.checks.filter((c) => STATIC_FAST_CHECKS.has(c.name)).map((c) => c.name),
    'any change (format:check, brand:check, check:docs and the identifiers read every file)',
  ]);
  pick('static-types', check('typecheck').length > 0 ? ['typecheck'] : []);
  for (const part of LINT_PARTS) pick(`lint-${part.name}`, result.lintParts[part.name] ?? []);

  // ── the quarantine: the gated test shards re-run in full when it changes ──
  const quarantine = changed.filter((file) => matches(file, QUARANTINE_INPUTS));

  // ── tests ──
  const v = result.vitest;
  const unitAll = (v.node.all && v.unit.all) || quarantine.length > 0;
  const unitFiles = [...new Set([...v.node.files, ...v.unit.files])].sort();
  const unit = unitAll ? { all: true, files: [] } : unitFiles.length > 0 ? { all: false, files: unitFiles } : null;
  if (unit !== null)
    pick(
      'unit',
      unitAll
        ? ['vitest node + unit: every test', ...quarantine]
        : ['vitest node + unit: the tests the change reaches'],
    );
  pick('server', [
    ...(v.server.files.length > 0 ? ['vitest server: the tests the change reaches'] : []),
    ...quarantine,
  ]);
  pick('browser-chromium', [
    ...(v.browser.files.length > 0 ? ['vitest browser: the tests the change reaches'] : []),
    ...quarantine,
  ]);
  pick('backend', check('check:backend'));

  const e2eAll = result.e2e.all || quarantine.length > 0;
  const specs = result.e2e.files;
  const e2e = e2eAll ? { all: true, specs: [] } : specs.length > 0 ? { all: false, specs } : null;
  if (e2e !== null) {
    const others = e2eAll ? ['every spec'] : specs.filter((spec) => spec !== GALLERY_SPEC);
    pick('e2e-chromium-*', others);
    pick('e2e-gallery-*', e2eAll || specs.includes(GALLERY_SPEC) ? [e2eAll ? 'every spec' : GALLERY_SPEC] : []);
  }

  // ── the long checks ──
  pick('generators-*', check('check:generators'));
  const capAll = check('check:capabilities');
  const capGroups = result.checks
    .filter((c) => c.name.startsWith('check:capabilities --only '))
    .map((c) => c.name.slice('check:capabilities --only '.length));
  const capabilities =
    capAll.length > 0 ? { all: true, groups: [] } : capGroups.length > 0 ? { all: false, groups: capGroups } : null;
  if (capabilities !== null) pick('capabilities-*', capAll.length > 0 ? capAll : capGroups.map((g) => `group ${g}`));
  pick('bundles', check('check:bundles'));
  pick('vitals', check('check:vitals'));
  pick('rebrand', check('check:rebrand'));

  // ── Rust and Windows ──
  pick('rust', [...result.crates.map((crate) => `crate ${crate}`), ...check('conformance:rust')]);
  pick('windows', result.platforms.windows.needed ? result.platforms.windows.because : []);

  // gitleaks reads the commit's history, which every change adds to.
  pick('secrets', ['the new commits (gitleaks reads the history)']);

  const outsideT3 = result.checks
    .filter((c) => OUTSIDE_T3.has(c.name))
    .map((c) => ({ name: c.name, command: c.command }));
  return {
    shards: [...picked.entries()].map(([name, because]) => ({ name, because })),
    unit,
    e2e,
    capabilities,
    outsideT3,
  };
}
