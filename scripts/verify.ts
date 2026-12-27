/**
 * verify — THE gate before saying "done": every host check, in order, stopping at the first failure.
 *   check:static → test → check:capabilities → test:browser:chromium → check:generators → check:bundles
 *   → check:vitals → e2e (prebuilt) → check:rebrand
 * Each step prints its command, then `ok`/`FAILED` with its duration; the summary lists every step run. The
 * container lanes (`pnpm check:containers`) and Tier-B perf (`pnpm test:perf`) are not part of it.
 *
 * Load: before each Playwright and vitest step it reads the 1-minute load average against the cores. On a busy
 * machine (other agents, other lanes) Playwright's default (half the cores) oversubscribes the CPU and tests time
 * out; so when the load is high it caps the workers (PW_WORKERS, vitest's --maxWorkers) and prints one line saying
 * so (scripts/lib/load.ts, shared with check:generators). It never touches a budget: the vitals spec calibrates its
 * own (tests/vitals). An explicit PW_WORKERS or VITEST_MAX_WORKERS (or CI) is left alone.
 *
 * Usage: pnpm verify [--from <step>]   (resume at a step after fixing it, e.g. --from check:bundles)
 */
import { spawnSync } from 'node:child_process';
import { parseArgs } from 'node:util';
import { machineLoad, planVitestWorkers, planWorkers } from './lib/load.ts';
import { REPO_ROOT } from './lib/paths.ts';

interface Step {
  readonly name: string;
  readonly command: string;
  /** Runs Playwright (e2e projects): its worker count adapts to the machine's load. */
  readonly playwright?: boolean;
  /** Runs vitest (`--maxWorkers` is appended): its worker count adapts to the machine's load too. */
  readonly vitest?: boolean;
}

export const STEPS: readonly Step[] = [
  { name: 'check:static', command: 'pnpm check:static' },
  { name: 'test', command: 'pnpm test', vitest: true },
  // Each capability switch at its other value: its owner's unit tests still pass (and one typecheck, all flipped).
  { name: 'check:capabilities', command: 'pnpm check:capabilities' },
  { name: 'test:browser:chromium', command: 'pnpm test:browser:chromium', vitest: true },
  { name: 'check:generators', command: 'pnpm check:generators' },
  { name: 'check:bundles', command: 'pnpm check:bundles' },
  // Lab Web Vitals budgets against the dist/web check:bundles has just built (`pnpm check:vitals` builds it itself).
  { name: 'check:vitals', command: 'pnpm exec playwright test -c playwright.vitals.config.ts' },
  { name: 'e2e', command: 'PW_PREBUILT=1 pnpm test:e2e', playwright: true },
  { name: 'check:rebrand', command: 'pnpm check:rebrand', playwright: true },
];

const log = (line: string): void => {
  process.stdout.write(`${line}\n`);
};

function main(argv: readonly string[]): number {
  const { values } = parseArgs({ args: [...argv], options: { from: { type: 'string' } } });
  const start = values.from === undefined ? 0 : STEPS.findIndex((step) => step.name === values.from);
  if (start < 0) {
    log(`verify: unknown step '${values.from ?? ''}'; steps: ${STEPS.map((step) => step.name).join(', ')}`);
    return 2;
  }
  const done: string[] = [];
  for (const step of STEPS.slice(start)) {
    log(`\n━━ verify: ${step.name}  (${step.command})`);
    const env = { ...process.env };
    if (step.playwright === true) {
      const plan = planWorkers({ ...machineLoad(), requested: process.env['PW_WORKERS'] });
      if (plan.workers !== null) env['PW_WORKERS'] = String(plan.workers);
      if (plan.notice !== null) log(plan.notice);
    }
    let command = step.command;
    if (step.vitest === true) {
      const plan = planVitestWorkers({ ...machineLoad(), requested: process.env['VITEST_MAX_WORKERS'] });
      if (plan.workers !== null) command = `${command} --maxWorkers=${String(plan.workers)}`;
      if (plan.notice !== null) log(plan.notice);
    }
    const began = Date.now();
    const result = spawnSync(command, { cwd: REPO_ROOT, env, shell: true, stdio: 'inherit' });
    const took = `${((Date.now() - began) / 1000).toFixed(0)}s`;
    if (result.status !== 0) {
      log(`\n━━ verify: ${step.name} FAILED after ${took}`);
      if (done.length > 0) log(`   passed before it: ${done.join(', ')}`);
      log(`   fix it, then resume with: pnpm verify --from ${step.name}`);
      return result.status ?? 1;
    }
    done.push(`${step.name} (${took})`);
    log(`━━ verify: ${step.name} ok (${took})`);
  }
  log(`\n━━ verify: all green — ${done.join(', ')}`);
  return 0;
}

if (import.meta.main) process.exitCode = main(process.argv.slice(2));
