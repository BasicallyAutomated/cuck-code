/**
 * The OpenCode head-to-head benchmark and its release gate (A4b.10; DESIGN § Beating OpenCode › New items 1): every
 * task through the app and OpenCode with the same model, budget and machine, several times. REAL, billed calls; the
 * arguments and keys are in server/features/evaluations/benchmark/cli.ts. Exit status: 0 the gate passed, 1 it
 * failed, 2 unmeasured, 64 bad arguments.
 *
 *   node scripts/benchmark.ts --models fireworks/glm-5p3,anthropic/claude-sonnet-5-5 --main fireworks/glm-5p3
 *
 * The proof (recorded provider, no vendor) is scripts/verify/benchmark.ts.
 */
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const cli = fileURLToPath(new URL('../server/features/evaluations/benchmark/cli.ts', import.meta.url));
const run = spawnSync(process.execPath, ['--no-warnings', cli, ...process.argv.slice(2)], {
  stdio: 'inherit',
  env: { ...process.env },
});
process.exit(run.status ?? 1);
