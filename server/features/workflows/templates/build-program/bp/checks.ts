/**
 * The merge check, the one the integrator runs on a batch and the one every lane runs in its pre-flight (the SAME
 * function: a lane that is green here is green at merge). It follows the project's working policy (A4g.14):
 * speed first, only the FAST checks whose declared inputs the change touches run (or the project's own selector,
 * through the `command` port, given `{policy}`); thorough, every check runs. Gate-tier checks otherwise wait for the
 * wave gate. Two built-in reds come first: a lane that edits a file only the integrator edits, and a lane whose
 * database is not its own.
 */
import { spawnSync } from 'node:child_process';
import type { BuildProgramConfig, CheckSpec } from './config.ts';
import { globMatch, mergeTargeted, touches } from './config.ts';

export interface CheckRed {
  readonly check: string;
  /** The changed files the red is traced to (its inputs the change touched). */
  readonly files: readonly string[];
  readonly output: string;
}

export interface MergeCheckResult {
  readonly green: boolean;
  readonly selected: readonly string[];
  readonly reds: readonly CheckRed[];
}

const tail = (text: string, max = 1500): string => (text.length > max ? text.slice(-max) : text);

export function runCheck(check: CheckSpec, cwd: string, env: NodeJS.ProcessEnv): { ok: boolean; output: string } {
  const [command, ...args] = check.argv;
  if (command === undefined) return { ok: false, output: 'the check has no command' };
  const run = spawnSync(command, args, { cwd, env, encoding: 'utf8', timeout: 15 * 60_000 });
  return { ok: run.status === 0, output: tail(`${run.stdout}${run.stderr}${run.error?.message ?? ''}`) };
}

/**
 * The targeted merge check over `files` (what the change touched), run in `cwd` against `base` (the integration head
 * it merges onto). `lane` is set in a pre-flight: the lane may not touch integrator-owned files.
 */
export function mergeCheck(
  config: BuildProgramConfig,
  cwd: string,
  files: readonly string[],
  base: string,
  env: NodeJS.ProcessEnv,
  lane: string | null,
): MergeCheckResult {
  const reds: CheckRed[] = [];
  if (lane !== null) {
    const owned = files.filter((file) => config.integratorOwned.some((glob) => globMatch(glob, file)));
    if (owned.length > 0)
      reds.push({
        check: 'integrator-owned',
        files: owned,
        output: `lane ${lane} edits files only the integrator edits: ${owned.join(', ')} (put strings in its fragment)`,
      });
    const db = env['BP_DB'] ?? '';
    if (config.database !== null && !db.includes(`${lane}.db`))
      reds.push({ check: 'own-database', files: [], output: `lane ${lane} is not on its own database (${db})` });
  }
  if (config.mergeCheck.kind === 'command') {
    const argv = config.mergeCheck.argv.map((word) =>
      word.replaceAll('{base}', base).replaceAll('{policy}', config.testPolicy),
    );
    const run = runCheck({ id: 'merge-check', inputs: [], argv, tier: 'fast' }, cwd, env);
    if (!run.ok) reds.push({ check: 'merge-check', files, output: run.output });
    return { green: reds.length === 0, selected: ['merge-check'], reds };
  }
  const selected = mergeTargeted(config.testPolicy)
    ? config.checks.filter((check) => check.tier === 'fast' && touches(check.inputs, files).length > 0)
    : config.checks;
  for (const check of selected) {
    const run = runCheck(check, cwd, env);
    // A red is traced by the files it read; a thorough run of a check the change does not touch names every file.
    const traced = touches(check.inputs, files);
    if (!run.ok) reds.push({ check: check.id, files: traced.length > 0 ? traced : files, output: run.output });
  }
  return { green: reds.length === 0, selected: selected.map((check) => check.id), reds };
}
