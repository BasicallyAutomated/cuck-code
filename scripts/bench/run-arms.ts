/**
 * Runs the end-task benchmark on the owner's repositories (A5.43; docs/architecture/quality-program.md § The
 * benchmark): admitted corpus tasks × quality arms × harnesses × k trials, each in a fresh isolated tree, judged by
 * the hidden tests written last. Model calls go through the APP'S OWN POOLS: a throwaway local engine started with
 * this environment's vendor keys bills and ledgers every call (server/features/evaluations/benchmark/pool-model.ts).
 * These are REAL, billed calls, and the agents run commands they choose on THIS machine: run it through the memory
 * gate (`heavy --mem <GB> -- node scripts/bench/run-arms.ts …`).
 *
 *   node scripts/bench/run-arms.ts --model fireworks/glm-5p3 --arms baseline [--harness app,bash-baseline] [--k 3]
 *     [--split held-out,canary] [--repo autohub,cuckcode] [--task <id>]… [--wall-s 1200] [--parallel 2]
 *     [--out <dir>] [--work <dir>] [--cache <dir>] [--seed 1] [--keep-trees]
 *
 * Writes `<out>/trials.jsonl` (one record per trial, appended as each ends; a re-run skips the trials already there),
 * `<out>/report.md` and `<out>/report.json`. Claude Code (`--harness claude-code`) runs only with `--claude-account`
 * and `--claude-binary`, and only the baseline arm until the CLAUDE lane's hooks carry arms.
 * Exit status: 0 done, 64 bad arguments.
 */
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const cli = fileURLToPath(new URL('../../server/features/evaluations/benchmark/cli-run-arms.ts', import.meta.url));
const run = spawnSync(process.execPath, ['--no-warnings', cli, ...process.argv.slice(2)], { stdio: 'inherit' });
process.exit(run.status ?? 1);
