/**
 * lint — ESLint over the repo with `--max-warnings=0`, as four separate runs that together are `eslint .`
 * (docs/ci-shards.md § The static shards):
 *   src       eslint src
 *   packages  eslint packages
 *   server    eslint server
 *   rest      eslint . minus those three folders (scripts, tools, tests, config, brand, site, runner, root files, …)
 *
 * Why not one run: the type-aware rules over the whole tree hold every TypeScript program at once, about 8 GB, at the
 * heap ceiling below, and the run then spends most of its time collecting garbage (measured 2026-11-16 on an idle
 * The WSL rig: `eslint .` 642 s at an 8.2 GB peak; the four parts 214 s together, the largest 69 s at 5.9 GB). The parts
 * are a partition of `eslint .`: the same flat config and the same global ignores, every file in exactly one part
 * (`rest` is `.` with the other three ignored, so a new top-level folder lands there by construction), and
 * `--max-warnings=0` on each part is the same rule as on the whole. scripts/lint.test.ts holds the partition.
 *
 * Usage: node scripts/lint.ts [--part <src|packages|server|rest>[,…]] [--list] [eslint options…]
 *   (no --part)  every part, one after the other; the exit code is the first non-zero one, and every part runs
 *   --part       only these parts (the static shards run one part each: scripts/t3.sh)
 *   --list       print each part's ESLint arguments, run nothing
 * Other options (`--fix`, `--cache`, `--format json`, …) go to every part. A file or folder argument runs ESLint
 * once over exactly those paths, unpartitioned (`pnpm lint src/app/foo.ts`).
 */
import { spawnSync } from 'node:child_process';
import { REPO_ROOT } from './lib/paths.ts';

export interface LintPart {
  readonly name: string;
  /** The paths and ignore patterns this part passes to ESLint. */
  readonly args: readonly string[];
}

/** The folders that are a part of their own; everything else is `rest`. */
export const OWN_PARTS = ['src', 'packages', 'server'] as const;

export const LINT_PARTS: readonly LintPart[] = [
  ...OWN_PARTS.map((dir) => ({ name: dir, args: [dir] })),
  { name: 'rest', args: ['.', ...OWN_PARTS.flatMap((dir) => ['--ignore-pattern', `${dir}/**`])] },
];

/** The part a repo-relative file belongs to (the partition, as scripts/lint.test.ts checks it). */
export function partOf(file: string): string {
  return OWN_PARTS.find((dir) => file === dir || file.startsWith(`${dir}/`)) ?? 'rest';
}

/** The heap the type-aware rules need (the 6 GB `.npmrc` gives every node process is not enough for a part either). */
const HEAP_MB = 8192;
const ESLINT = ['--max-old-space-size=' + String(HEAP_MB), 'node_modules/eslint/bin/eslint.js'];

/** ESLint options that take a value: their value is not a path argument. */
const VALUE_OPTIONS = new Set([
  '--format',
  '-f',
  '--output-file',
  '-o',
  '--cache-location',
  '--cache-strategy',
  '--rule',
  '--rulesdir',
  '--plugin',
  '--parser',
  '--parser-options',
  '--env',
  '--global',
  '--config',
  '-c',
  '--ignore-pattern',
  '--max-warnings',
  '--concurrency',
  '--fix-type',
  '--stats',
]);

export interface LintPlan {
  /** One ESLint argv (after `node`) per run, with the part's name ('paths' for an unpartitioned run). */
  readonly runs: readonly { readonly name: string; readonly argv: readonly string[] }[];
  readonly list: boolean;
}

export function plan(argv: readonly string[]): LintPlan {
  let parts: string[] | null = null;
  let list = false;
  const options: string[] = [];
  const paths: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] ?? '';
    if (arg === '--part') {
      parts = (argv[++i] ?? '').split(',').filter((part) => part !== '');
      continue;
    }
    if (arg.startsWith('--part=')) {
      parts = arg
        .slice('--part='.length)
        .split(',')
        .filter((part) => part !== '');
      continue;
    }
    if (arg === '--list') {
      list = true;
      continue;
    }
    if (arg.startsWith('-')) {
      options.push(arg);
      if (VALUE_OPTIONS.has(arg) && i + 1 < argv.length) options.push(argv[++i] ?? '');
      continue;
    }
    paths.push(arg);
  }
  const tail = [...options, '--max-warnings=0'];
  if (paths.length > 0) {
    if (parts !== null) throw new Error('lint: --part and path arguments cannot be combined');
    return { runs: [{ name: 'paths', argv: [...ESLINT, ...paths, ...tail] }], list };
  }
  // `--cache`: one cache file per part, since a run prunes the entries of every file it did not lint.
  const perPartCache = options.includes('--cache') && !options.some((o) => o === '--cache-location');
  const known = new Set(LINT_PARTS.map((part) => part.name));
  for (const part of parts ?? []) {
    if (!known.has(part)) throw new Error(`lint: no part '${part}' (parts: ${[...known].join(', ')})`);
  }
  const chosen = LINT_PARTS.filter((part) => parts === null || parts.includes(part.name));
  return {
    runs: chosen.map((part) => ({
      name: part.name,
      argv: [
        ...ESLINT,
        ...part.args,
        ...(perPartCache ? ['--cache-location', `node_modules/.cache/eslint/${part.name}/`] : []),
        ...tail,
      ],
    })),
    list,
  };
}

function main(argv: readonly string[]): number {
  let lintPlan: LintPlan;
  try {
    lintPlan = plan(argv);
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    return 2;
  }
  if (lintPlan.list) {
    for (const run of lintPlan.runs)
      process.stdout.write(`${run.name.padEnd(9)} eslint ${run.argv.slice(2).join(' ')}\n`);
    return 0;
  }
  let code = 0;
  for (const run of lintPlan.runs) {
    const started = Date.now();
    const result = spawnSync(process.execPath, [...run.argv], { cwd: REPO_ROOT, stdio: 'inherit' });
    const status = result.status ?? 1;
    const took = ((Date.now() - started) / 1000).toFixed(1);
    if (lintPlan.runs.length > 1 || process.env['LINT_TIMES'] === '1')
      process.stderr.write(
        `lint: part ${run.name} ${status === 0 ? 'ok' : `FAIL (exit ${String(status)})`} in ${took}s\n`,
      );
    if (status !== 0 && code === 0) code = status;
  }
  return code;
}

if (import.meta.main) process.exitCode = main(process.argv.slice(2));
