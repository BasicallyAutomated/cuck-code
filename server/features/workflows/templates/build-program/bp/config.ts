/**
 * The Build Program's project config (`.build-program/config.json`), written by the "Build Program" starter from the
 * three answers (the plan, the repos, the machines) and read by every step of the step tool. Self-contained: this
 * folder is copied into the project and runs there with plain Node (type stripping), so it imports only `node:*`.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';

/**
 * How a check is used under the working policy (A4g.14): `fast` (a typecheck, a size budget: seconds) runs at
 * pre-flight and at merges when the change touches its inputs; `gate` (e2e, browser, generators, full suites, lint,
 * bundles, builds) runs once, in the wave gate, unless the project is `thorough`.
 */
export type CheckTier = 'fast' | 'gate';

/** One check the project runs: its id, the files it reads (globs) and its command. */
export interface CheckSpec {
  readonly id: string;
  /** Globs (`src/**`, `budgets.json`): a change to a matching file selects the check (the targeted merge check). */
  readonly inputs: readonly string[];
  readonly argv: readonly string[];
  readonly tier: CheckTier;
}

/**
 * The project's working policy (A4g.14; the same two choices as @cuckcode/agent-runtime's `TestPolicy`, kept here as
 * literals because this folder runs in the project with plain Node and imports only `node:*`; a test holds the two
 * equal). `speed-first`: a merge checks the fast checks its change touches; `thorough`: every check at every merge.
 */
export type TestPolicy = 'speed-first' | 'thorough';

/** What a merge check runs under `policy`: true = targeted (only the checks the change touches). */
export const mergeTargeted = (policy: TestPolicy): boolean => policy !== 'thorough';

/**
 * The merge check, through a port: the template's own selector (`declared-inputs`: every check whose inputs the
 * change touches) or the project's own command (`{base}` is the integration head it is checked against), so a
 * repo's real targeted selector (this repo's own `scripts/t2.sh --base {base}`) drops in with no edit to the flow.
 */
export type MergeCheckSpec =
  { readonly kind: 'declared-inputs' } | { readonly kind: 'command'; readonly argv: readonly string[] };

export interface BuildProgramConfig {
  /** The plan the owner wrote (a path in the repo). */
  readonly plan: string;
  /** The ledger: the whole scope, one line per deliverable (a path in the repo). */
  readonly ledger: string;
  readonly wave: string;
  /** The wave's integration branch (lanes branch from it; only the integrator merges into it). */
  readonly integration: string;
  /** What the integration branch starts from. */
  readonly base: string;
  /** Move `base` to the integration head after a green wave gate (only when the owner's deploy plan wants it). */
  readonly moveBase: boolean;
  readonly preflight: boolean;
  /** The lane agent: called as `<argv> work|fix <lane> <lines>` inside the lane's tree. */
  readonly laneAgent: readonly string[];
  /** A template database each lane gets a copy of (seconds, not minutes); null: the project has none. */
  readonly database: { readonly template: string } | null;
  /** Strings: each lane writes `<dir>/<lane>/<locale>.json`; the integrator folds them into `<target>/<locale>.json`. */
  readonly fragments: { readonly dir: string; readonly target: string; readonly locales: readonly string[] } | null;
  /** Files only the integrator edits (merged catalogs, the ledger, versions, generated outputs). */
  readonly integratorOwned: readonly string[];
  readonly checks: readonly CheckSpec[];
  readonly mergeCheck: MergeCheckSpec;
  /** The wave gate: every check, one shard each, across every machine. */
  readonly gate: { readonly shards: readonly string[] };
  /** Lines per lane (1–6). */
  readonly linesPerLane: number;
  /** The working policy (`.build-program/WORKING-POLICY.md` says it in words; this makes the merge check follow it). */
  readonly testPolicy: TestPolicy;
  /**
   * The soft round barrier: the next round's sweep starts once at most this many of the round's lanes are still at
   * work (always at least one finished); those are carried in flight and merge in a later batch. 0: a hard barrier.
   */
  readonly softBarrier: number;
  /**
   * The next wave, whose integration branch is cut as soon as its lines' dependencies in this wave are merged (not
   * when this wave closes); null: none planned yet.
   */
  readonly nextWave: {
    readonly wave: string;
    readonly integration: string;
    /** Cut as soon as its dependencies here are merged (default); false waits for the close (the old way). */
    readonly early: boolean;
  } | null;
  /** The previous wave's integration branch: its later merges flow into this one at each batch's first step. */
  readonly upstream: string | null;
  /** A process change (`bp propose`) needs a measurement newer than the last change (`bp measure`). */
  readonly measureBeforeChange: boolean;
}

export const CONFIG_PATH = '.build-program/config.json';

const strings = (value: unknown): readonly string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
const text = (value: unknown, fallback: string): string =>
  typeof value === 'string' && value !== '' ? value : fallback;
const record = (value: unknown): Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};

/** The config, every field checked; a missing one takes its default. */
export function parseConfig(raw: unknown): BuildProgramConfig {
  const c = record(raw);
  const db = record(c['database']);
  const fragments = record(c['fragments']);
  const merge = record(c['mergeCheck']);
  const checks = (Array.isArray(c['checks']) ? (c['checks'] as unknown[]) : []).map((item) => {
    const check = record(item);
    const tier: CheckTier = check['tier'] === 'gate' ? 'gate' : 'fast';
    return { id: text(check['id'], ''), inputs: strings(check['inputs']), argv: strings(check['argv']), tier };
  });
  const next = record(c['nextWave']);
  const wave = text(c['wave'], 'W1');
  return {
    plan: text(c['plan'], 'PLAN.md'),
    ledger: text(c['ledger'], 'LEDGER.md'),
    wave,
    integration: text(c['integration'], `integ-${wave.toLowerCase()}`),
    base: text(c['base'], 'main'),
    moveBase: c['moveBase'] === true,
    preflight: c['preflight'] !== false,
    laneAgent: strings(c['laneAgent']),
    database: typeof db['template'] === 'string' ? { template: db['template'] } : null,
    fragments:
      typeof fragments['dir'] === 'string'
        ? {
            dir: fragments['dir'],
            target: text(fragments['target'], path.dirname(fragments['dir'])),
            locales: strings(fragments['locales']),
          }
        : null,
    integratorOwned: strings(c['integratorOwned']),
    checks: checks.filter((check) => check.id !== '' && check.argv.length > 0),
    mergeCheck:
      merge['kind'] === 'command' ? { kind: 'command', argv: strings(merge['argv']) } : { kind: 'declared-inputs' },
    gate: { shards: strings(record(c['gate'])['shards']) },
    linesPerLane: Math.max(1, Math.min(6, Number(c['linesPerLane'] ?? 1) || 1)),
    testPolicy: c['testPolicy'] === 'thorough' ? 'thorough' : 'speed-first',
    softBarrier: Math.max(0, Math.min(16, Math.floor(Number(c['softBarrier'] ?? 2)) || 0)),
    nextWave:
      typeof next['wave'] === 'string' && next['wave'] !== ''
        ? {
            wave: next['wave'],
            integration: text(next['integration'], `integ-${next['wave'].toLowerCase()}`),
            early: next['early'] !== false,
          }
        : null,
    upstream: typeof c['upstream'] === 'string' && c['upstream'] !== '' ? c['upstream'] : null,
    measureBeforeChange: c['measureBeforeChange'] !== false,
  };
}

export const readConfig = (root: string): BuildProgramConfig =>
  parseConfig(JSON.parse(readFileSync(path.join(root, CONFIG_PATH), 'utf8')) as unknown);

/** `*` within one path part, `**` across parts. */
export function globMatch(pattern: string, file: string): boolean {
  let source = '';
  for (let index = 0; index < pattern.length; index += 1) {
    const char = pattern[index] ?? '';
    if (char === '*' && pattern[index + 1] === '*') {
      source += '.*';
      index += 1;
      if (pattern[index + 1] === '/') index += 1;
    } else if (char === '*') source += '[^/]*';
    else source += char.replace(/[.+?^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${source}$`).test(file);
}

export const touches = (globs: readonly string[], files: readonly string[]): readonly string[] =>
  files.filter((file) => globs.some((glob) => globMatch(glob, file)));
