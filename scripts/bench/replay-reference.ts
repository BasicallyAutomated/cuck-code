/**
 * The positive control of an end-task benchmark trial (A5.43; docs/architecture/end-task-benchmark.md § Running it):
 * each admitted task's reference change, applied by a stand-in agent, through the whole trial path (the isolated
 * tree, the setup, the path sandbox, the bench venv, the judge's ground, the judge, the typecheck). A held-out or dev
 * task must pass and a canary must fail, with nothing counted as tamper. No model is called. Exit status: 0 every task
 * as expected, 1 any not, 64 bad arguments.
 *
 * Judges run test commands: run this through the memory gate (`heavy --mem <GB> -- node scripts/bench/replay-reference.ts …`).
 *
 *   node scripts/bench/replay-reference.ts [--task <repo>/<task>]… [--cache <dir>] [--work <dir>] [--no-sandbox]
 */
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const cli = fileURLToPath(
  new URL('../../server/features/evaluations/benchmark/cli-replay-reference.ts', import.meta.url),
);
const run = spawnSync(process.execPath, ['--no-warnings', cli, ...process.argv.slice(2)], { stdio: 'inherit' });
process.exit(run.status ?? 1);
