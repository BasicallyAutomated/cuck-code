/**
 * The gate's split, from the recorded shard durations (ledger A3.31; ./budget.ts): what scripts/t3.sh reads at start.
 *
 *   node scripts/lib/affected/shard-plan.ts [--durations <file>] [--sh | --json]
 *     --durations  the recorded durations (default: scripts/lib/affected/shard-durations.json)
 *     --sh         one `VARIABLE=count` line per sliced family, for t3.sh (nothing else on stdout)
 *     --json       the whole plan
 * Default: the plan in words (the splits, and every shard's estimate against its budget).
 */
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { REPO_ROOT } from '../paths.ts';
import { planShards } from './budget.ts';
import type { RecordedDurations } from './durations.ts';

export const DURATIONS_FILE = path.join(REPO_ROOT, 'scripts/lib/affected/shard-durations.json');

export function readDurations(file: string): RecordedDurations {
  if (!existsSync(file)) return { recorded: 'none', shards: {} };
  const value: unknown = JSON.parse(readFileSync(file, 'utf8'));
  if (typeof value !== 'object' || value === null || typeof (value as { shards?: unknown }).shards !== 'object')
    throw new Error(`${file}: not a shard durations file`);
  return value as RecordedDurations;
}

function main(argv: readonly string[]): number {
  const { values } = parseArgs({
    args: [...argv],
    options: { durations: { type: 'string' }, sh: { type: 'boolean' }, json: { type: 'boolean' } },
  });
  const plan = planShards(readDurations(values.durations ?? DURATIONS_FILE));
  if (values.sh === true) {
    for (const [variable, count] of Object.entries(plan.counts)) process.stdout.write(`${variable}=${String(count)}\n`);
    return 0;
  }
  if (values.json === true) {
    process.stdout.write(`${JSON.stringify(plan, null, 2)}\n`);
    return 0;
  }
  process.stdout.write(
    `shard plan: ${Object.entries(plan.counts)
      .map(([variable, count]) => `${variable}=${String(count)}`)
      .join(' ')}\n`,
  );
  for (const split of plan.splits)
    process.stdout.write(`  split ${split.family}: ${String(split.from)} → ${String(split.to)} (${split.why})\n`);
  for (const e of plan.estimates)
    process.stdout.write(
      `  ${e.estimateS > e.budgetS ? 'OVER' : 'ok  '} ${e.shard.padEnd(22)} ${String(e.estimateS).padStart(5)} s of ${String(e.budgetS)} s\n`,
    );
  return plan.over.length === 0 ? 0 : 1;
}

if (import.meta.main) process.exitCode = main(process.argv.slice(2));
