/**
 * Admits drafted end-task benchmark tasks (A5.43; docs/architecture/quality-program.md § The benchmark). A draft is a
 * corpus folder (`server/features/evaluations/benchmark/corpus/<repo>/<task>/task.json`) a person wrote: the request,
 * the parent and reference commits, the judge's paths and command, the setup. Admission makes a tree at the reference
 * and one at the parent, runs the judge on both, and admits the task ONLY when the reference passes and the parent
 * fails (a canary: both fail; a test-writing task: the reference's tests also kill every mutant). Admitted, the judge's
 * files are copied from the reference into `judge/` and task.json gains its `admitted` record; refused, nothing is
 * written. Exit status: 0 every task admitted, 1 any refused, 64 bad arguments.
 *
 * Judges run test commands: run this through the memory gate (`heavy --mem <GB> -- node scripts/bench/admit-task.ts …`).
 *
 *   node scripts/bench/admit-task.ts --task <repo>/<task>… [--corpus <dir>] [--cache <dir>] [--work <dir>]
 *     [--repo-path <repo>=<path>]… [--force]
 */
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const cli = fileURLToPath(new URL('../../server/features/evaluations/benchmark/cli-admit-task.ts', import.meta.url));
const run = spawnSync(process.execPath, ['--no-warnings', cli, ...process.argv.slice(2)], { stdio: 'inherit' });
process.exit(run.status ?? 1);
