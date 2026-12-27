/**
 * check:capabilities — every capability switch (config/capabilities.ts) at its OTHER value keeps its tests green, so
 * a team can turn any switch either way without a red gate. A test of a switch's on-behaviour must pin the switch
 * on (`vi.mock` of config/capabilities.ts, docs/recipes/add-a-capability.md), never lean on today's default.
 *
 *  - Types: every switch is widened (`true as boolean`, `'none' as 'none' | 'optional'`), so no value changes a
 *    type; checked here, and proved once by `tsc -b` in a throwaway copy with EVERY switch flipped.
 *  - Tests: for each switch, and each value it does not ship with, a copy of the file with that one value changed
 *    (under node_modules/.cache, never the real file), and the unit tests of its owner (GROUP_TESTS, plus every unit
 *    test naming `CAPABILITIES.<group>`) run against it: `CAPABILITIES_FILE` makes vitest resolve every import of
 *    config/capabilities.ts to the copy (vitest.config.ts). Runs in parallel, a few vitest processes at a time.
 *
 * Usage: node scripts/check-capabilities.ts [--only <group>[.<switch>][,…]] [--shard <k>/<n>] [--no-typecheck]
 *   --only   these groups or switches only (comma-separated)
 *   --shard  the k-th of n slices of the switch values (dealt round-robin, so each slice holds a share of every
 *            group), for running the check as n parallel jobs (docs/ci-shards.md); the every-switch typecheck runs
 *            in slice 1 only. The n slices together are exactly the whole run.
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { CAPABILITIES } from '../config/capabilities.ts';
import { makeCopy, snapshot } from './gen/check-generators.ts';
import { pool } from './lib/load.ts';
import { memoryLimitBytes, planVitestPool } from './lib/memory.ts';
import { REPO_ROOT } from './lib/paths.ts';

export const CAPABILITIES_FILE = 'config/capabilities.ts';
/** Memory held back for the `tsc -b` with every switch flipped, which runs beside the vitest pool. */
const TYPECHECK_RESERVE_GB = 4;

/**
 * The unit tests that own each group's behaviour, besides any test naming `CAPABILITIES.<group>`. The shell's tests
 * run for every switch (the shell shows what the switches leave). A new group needs an entry here.
 */
export const GROUP_TESTS: Readonly<Record<string, readonly string[]>> = {
  chat: ['tests/unit/features/chat', 'tests/unit/chat', 'tests/unit/markdown', 'src/app/markdown', 'src/workers'],
  commandPalette: [],
  notifications: [],
  files: ['tests/unit/features/files'],
  people: ['tests/unit/features/directory'],
  documents: ['tests/unit/features/documents', 'tests/unit/features/chat'],
  calendar: ['tests/unit/features/calendar'],
  messaging: ['tests/unit/features/chat', 'tests/unit/features/messaging', 'tests/unit/chat'],
  metrics: [],
  offline: ['tests/unit/platform'],
  media: ['tests/unit/media', 'tests/unit/features/images', 'tests/unit/features/chat', 'tests/unit/chat'],
  sharing: ['tests/unit/features/shared', 'tests/unit/features/chat'],
  projects: ['tests/unit/features/projects'],
  billing: ['tests/unit/billing', 'tests/unit/features/chat', 'packages/ui/src/Billing'],
  i18n: ['tests/unit/i18n'],
  analytics: ['tests/unit/analytics'],
  flags: ['tests/unit/flags'],
  tours: ['tests/unit/tours'],
  apps: [
    'tests/unit/features/apps',
    'tests/unit/features/chat',
    'packages/ui/src/Apps',
    'tests/unit/api/app-csp.test.ts',
  ],
  lifecycle: ['tests/unit/lifecycle'],
  agents: ['tests/unit/features/agents'],
  lab: ['tests/unit/features/lab'],
  help: ['tests/unit/help', 'packages/ui/src/Help'],
  personalize: ['tests/unit/personalize', 'tests/unit/theme', 'packages/ui/src/Personalize'],
  moderation: ['tests/unit/moderation', 'tests/unit/features/moderation', 'tests/unit/features/chat'],
  reach: ['tests/unit/reach', 'tests/unit/platform'],
  // The intro and the moments live in the shell (tests/unit/shell, always run): intro*.test.ts*.
  mascot: [],
  mail: ['tests/unit/features/mail'],
  export: ['tests/unit/export', 'tests/unit/features/chat', 'tests/unit/features/documents', 'packages/ui/src/Export'],
  code: ['tests/unit/features/code', 'tests/unit/code'],
  knowledge: ['tests/unit/knowledge-index'],
  finance: ['tests/unit/features/finance', 'packages/ui/src/Finance'],
  integrations: ['tests/unit/features/integrations'],
  plugins: [
    'tests/unit/plugins',
    'tests/unit/features/integrations',
    'tests/unit/features/chat',
    'packages/ui/src/Plugins',
  ],
  threeD: [
    'tests/unit/three-d',
    'tests/unit/features/files',
    'tests/unit/features/apps',
    'packages/ui/src/ThreeD',
    'packages/ui/src/Apps',
  ],
  overlays: ['tests/unit/overlays', 'packages/ui/src/Modal'],
  approvals: [
    'tests/unit/features/approvals',
    'tests/unit/features/chat',
    'tests/unit/features/mail',
    'packages/ui/src/Approval',
  ],
};
const ALWAYS = ['tests/unit/shell', 'tests/unit/pages'];

export interface Flip {
  readonly group: string;
  readonly key: string;
  /** The value to try, as source text (`false`, `'required'`). */
  readonly value: string;
}

/** Parses `--shard <k>/<n>` (1 ≤ k ≤ n). */
export function parseShard(text: string): { readonly index: number; readonly count: number } {
  const match = /^(\d+)\/(\d+)$/.exec(text);
  const index = Number(match?.[1]);
  const count = Number(match?.[2]);
  if (match === null || count < 1 || index < 1 || index > count) {
    throw new Error(`check:capabilities: --shard takes <k>/<n> with 1 ≤ k ≤ n, not '${text}'`);
  }
  return { index, count };
}

/** The k-th of n round-robin slices of the flips (k is 1-based): the slices are disjoint and together are all of them. */
export function shardOf<T>(all: readonly T[], index: number, count: number): T[] {
  return all.filter((_, position) => position % count === index - 1);
}

/**
 * The flips one run makes: the shard's slice, narrowed by `--only a,b` (groups or `group.switch`, comma-separated).
 * A name that matches no switch is refused: a merge's gate passing a stale group would otherwise flip nothing and pass.
 */
export function chooseFlips(
  all: readonly Flip[],
  shard: { readonly index: number; readonly count: number },
  only: string | undefined,
): Flip[] {
  const names = only === undefined ? null : only.split(',').filter((name) => name !== '');
  const matches = (flip: Flip, name: string): boolean => name === flip.group || name === `${flip.group}.${flip.key}`;
  for (const name of names ?? []) {
    if (!all.some((flip) => matches(flip, name)))
      throw new Error(`check:capabilities: --only ${name} names no group or switch of ${CAPABILITIES_FILE}`);
  }
  return shardOf(all, shard.index, shard.count).filter(
    (flip) => names === null || names.some((name) => matches(flip, name)),
  );
}

/** Each switch's line: `key: <literal> as <type>`; one-line groups hold several (`files: { a: …, b: … }`). */
const SWITCH = /\b(\w+):\s*(true|false|'[^']*')(\s+as\s+(boolean|(?:'[^']*'(?:\s*\|\s*)?)+))?/g;

/** Every value each switch does not ship with, read from the file's text (and checked against CAPABILITIES). */
export function flips(source: string, values: Readonly<Record<string, Readonly<Record<string, unknown>>>>): Flip[] {
  const out: Flip[] = [];
  const problems: string[] = [];
  for (const [group, switches] of Object.entries(values)) {
    for (const [key, current] of Object.entries(switches)) {
      const line = switchLine(source, group, key);
      const match = line === undefined ? null : new RegExp(SWITCH.source).exec(line.slice(line.indexOf(`${key}:`)));
      if (match === null) {
        problems.push(`${group}.${key}: no \`${key}: <literal> as <type>\` line found`);
        continue;
      }
      const type = match[4];
      if (type === undefined) {
        problems.push(
          `${group}.${key}: widen it (\`${match[2] ?? ''} as boolean\` or a union): a literal type makes the other ` +
            'value a type error and lint calls its branches constant',
        );
        continue;
      }
      const options = type === 'boolean' ? ['true', 'false'] : [...type.matchAll(/'[^']*'/g)].map((m) => m[0]);
      const shipped = typeof current === 'string' ? `'${current}'` : String(current);
      for (const value of options) if (value !== shipped) out.push({ group, key, value });
    }
  }
  if (problems.length > 0) throw new Error(`${CAPABILITIES_FILE}:\n  ${problems.join('\n  ')}`);
  return out;
}

/** The line holding `key:` inside `group`'s block (or its one-line group). */
function switchLine(source: string, group: string, key: string): string | undefined {
  const lines = source.split('\n');
  const start = lines.findIndex((line) => new RegExp(`^ {2}${group}: \\{`).test(line));
  if (start < 0) return undefined;
  if (lines[start]?.trimEnd().endsWith('},')) return lines[start];
  for (let index = start + 1; index < lines.length && lines[index] !== '  },'; index += 1) {
    if (new RegExp(`^ {4}${key}:`).test(lines[index] ?? '')) return lines[index];
  }
  return undefined;
}

/** The file with `flip` applied (one value changed, nothing else). */
export function applyFlip(source: string, flip: Flip): string {
  const line = switchLine(source, flip.group, flip.key);
  if (line === undefined) throw new Error(`${flip.group}.${flip.key}: not found`);
  const changed = line.replace(new RegExp(`\\b(${flip.key}:\\s*)(true|false|'[^']*')`), `$1${flip.value}`);
  return source.replace(line, changed);
}

/** Unit test files and folders for a group: its owners, the shell's, and every test naming the group. */
export function testsFor(group: string, root: string = REPO_ROOT): string[] {
  const named = ['tests/unit', 'src']
    .flatMap((dir) =>
      readdirSync(path.join(root, dir), { recursive: true, encoding: 'utf8' }).map((rel) => `${dir}/${rel}`),
    )
    .filter((rel) => /\.test\.tsx?$/.test(rel) && !rel.includes('.browser.'))
    .filter((rel) => new RegExp(`CAPABILITIES\\.${group}\\b`).test(readFileSync(path.join(root, rel), 'utf8')));
  const owners = GROUP_TESTS[group];
  if (owners === undefined) {
    throw new Error(`no GROUP_TESTS entry for capability group '${group}' (scripts/check-capabilities.ts): add one`);
  }
  return [...new Set([...ALWAYS, ...owners, ...named])].filter((rel) => existsSync(path.join(root, rel)));
}

interface Result {
  readonly code: number;
  readonly output: string;
}

function run(command: readonly string[], cwd: string, env: NodeJS.ProcessEnv = {}): Promise<Result> {
  return new Promise((resolve) => {
    const [bin = '', ...args] = command;
    const child = spawn(bin, args, { cwd, env: { ...process.env, FORCE_COLOR: '0', NO_COLOR: '1', ...env } });
    let output = '';
    child.stdout.on('data', (chunk: Buffer) => (output += chunk.toString()));
    child.stderr.on('data', (chunk: Buffer) => (output += chunk.toString()));
    child.on('close', (code) => {
      resolve({ code: code ?? 1, output });
    });
  });
}

/** Vitest's `FAIL <project> <file> > <suite> > <test>` lines, colours stripped, once each. */
export function failedTests(output: string): string[] {
  // eslint-disable-next-line no-control-regex -- the ANSI colour escapes vitest prints even with NO_COLOR
  const plain = output.replace(/\u001b\[[\d;]*m/g, '');
  const lines = plain.split('\n').flatMap((line) => {
    const match = /^\s*FAIL\s+(?:\|?\s*unit\s*\|?\s+)?(.+)$/.exec(line);
    return match?.[1] === undefined ? [] : [`    ${match[1].trim()}`];
  });
  return [...new Set(lines)];
}

const label = (flip: Flip): string => `${flip.group}.${flip.key} = ${flip.value}`;
const seconds = (since: number): string => `${((Date.now() - since) / 1000).toFixed(0)}s`;
const log = (line: string): void => {
  process.stdout.write(`${line}\n`);
};

async function typecheckAllFlipped(source: string, all: readonly Flip[]): Promise<Result> {
  const copies: string[] = [];
  const copy = makeCopy(snapshot(REPO_ROOT), copies, 'check-capabilities-');
  // One value per switch: the first it does not ship with.
  const seen = new Set<string>();
  let flipped = source;
  for (const flip of all) {
    if (seen.has(`${flip.group}.${flip.key}`)) continue;
    seen.add(`${flip.group}.${flip.key}`);
    flipped = applyFlip(flipped, flip);
  }
  writeFileSync(path.join(copy, CAPABILITIES_FILE), flipped);
  const result = await run(['pnpm', 'exec', 'tsc', '-b'], copy);
  if (result.code === 0) rmSync(copy, { recursive: true, force: true });
  else log(`check:capabilities: the typecheck copy is kept at ${copy}`);
  return result;
}

async function main(argv: readonly string[]): Promise<number> {
  const { values } = parseArgs({
    args: [...argv],
    options: {
      only: { type: 'string' },
      shard: { type: 'string' },
      'no-typecheck': { type: 'boolean', default: false },
    },
  });
  const started = Date.now();
  const source = readFileSync(path.join(REPO_ROOT, CAPABILITIES_FILE), 'utf8');
  const all = flips(source, CAPABILITIES);
  const shard = values.shard === undefined ? { index: 1, count: 1 } : parseShard(values.shard);
  // `--only a,b`: several groups (or switches) in one run, as a merge's gate passes them (scripts/t3.sh --cap-groups).
  const chosen = chooseFlips(all, shard, values.only);
  const dir = path.join(REPO_ROOT, 'node_modules/.cache/check-capabilities');
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });

  const cores = os.availableParallelism();
  const busy = os.loadavg()[0] ?? 0;
  // A few vitest processes at a time, each with a share of the cores (fewer when the machine is already busy).
  const free = Math.max(4, Math.round(cores - busy));
  const byCores = Math.max(2, Math.min(8, Math.floor(free / 6)));
  const withTypecheck = !values['no-typecheck'] && values.only === undefined && shard.index === 1;
  // ...and only as many as the memory it may use holds (a capped scope on a many-core rig: scripts/lib/memory.ts).
  const limitBytes = memoryLimitBytes();
  const { parallel, workers, memoryBound } = planVitestPool({
    parallel: byCores,
    workers: Math.max(2, Math.floor(free / byCores)),
    limitBytes,
    reserveGb: withTypecheck ? TYPECHECK_RESERVE_GB : 0,
    requestedParallel: process.env['CAPABILITIES_PARALLEL'],
    requestedWorkers: process.env['VITEST_MAX_WORKERS'],
  });
  log(
    `check:capabilities: ${String(chosen.length)} switch value(s)` +
      (shard.count > 1 ? ` (slice ${String(shard.index)} of ${String(shard.count)})` : '') +
      `, ${String(parallel)} at a time ` +
      `(${String(workers)} vitest workers each; load ${busy.toFixed(0)} on ${String(cores)} cores, ` +
      `${(limitBytes / 1024 ** 3).toFixed(0)} GB${memoryBound ? ', lowered to fit it' : ''}). ` +
      'Override: CAPABILITIES_PARALLEL=<n> VITEST_MAX_WORKERS=<n>',
  );

  const typecheck = withTypecheck ? typecheckAllFlipped(source, all) : null;
  const failures: string[] = [];
  // Each vitest process at a time gets its own lane, so its own Vite cache folder (vitest.config.ts: cacheDir per
  // lane), reused by the next run that takes the lane. (The 139 of 139 failures of W1 T3 were not this but Vitest's
  // file-system module cache, which runs with CAPABILITIES_FILE now skip: vitest.config.ts.)
  const baseLane = process.env['E2E_LANE'] ?? 'host';
  const freeLanes = Array.from({ length: parallel }, (_, slot) => `${baseLane}-cap${String(slot + 1)}`);
  await pool(
    chosen.map((flip) => async () => {
      const lane = freeLanes.pop() ?? `${baseLane}-cap0`;
      const began = Date.now();
      const file = path.join(dir, `${flip.group}.${flip.key}.${flip.value.replace(/\W/g, '')}.ts`);
      writeFileSync(file, applyFlip(source, flip));
      const tests = testsFor(flip.group);
      const result = await run(
        ['pnpm', 'exec', 'vitest', 'run', '--project', 'unit', `--maxWorkers=${String(workers)}`, ...tests],
        REPO_ROOT,
        { CAPABILITIES_FILE: file, E2E_LANE: lane },
      );
      freeLanes.push(lane);
      log(`  ${result.code === 0 ? 'ok  ' : 'FAIL'} ${label(flip)} (${seconds(began)})`);
      if (result.code !== 0) {
        failures.push(
          `${label(flip)}:\n${failedTests(result.output).slice(0, 20).join('\n') || result.output.slice(-2000)}`,
        );
      }
    }),
    parallel,
  );
  if (typecheck !== null) {
    const result = await typecheck;
    log(`  ${result.code === 0 ? 'ok  ' : 'FAIL'} typecheck with every switch flipped`);
    if (result.code !== 0) failures.push(`typecheck:\n${result.output.split('\n').slice(-30).join('\n')}`);
  }
  if (failures.length > 0) {
    process.stderr.write(
      `\ncheck:capabilities: ${String(failures.length)} failure(s):\n${failures.join('\n')}\n\n` +
        'A test of a switch’s on-behaviour must pin the switch on (vi.mock of config/capabilities.ts, see ' +
        'docs/recipes/add-a-capability.md › Tests to add); an off-state test pins it off. Re-run one with ' +
        '`pnpm check:capabilities --only <group>.<switch>`.\n',
    );
    return 1;
  }
  log(`check:capabilities: every switch passes its tests either way (${seconds(started)})`);
  return 0;
}

if (import.meta.main) process.exitCode = await main(process.argv.slice(2));
