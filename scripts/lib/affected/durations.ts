/**
 * Recorded gate-shard durations (ledger A3.31; docs/ci-shards.md § Shard budgets): how long each T3 shard took, read
 * from the dispatcher's history, which scripts/lib/affected/budget.ts plans the next split from. A family's slice count
 * at the time is read from the run itself (the highest slice number that ran in one gate's folder), so a recording made
 * under 8 capability slices is never read as if there were 12.
 *
 *   node scripts/lib/affected/durations.ts record --history <rq history.jsonl> [--since YYYY-MM-DD] [--out <file>]
 *
 * The output holds shard names and seconds only: no machine, path or command (the file is committed).
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { FAMILIES, familyOf } from './budget.ts';

export interface ShardDuration {
  /** The median of the recent passing runs, in seconds. */
  readonly seconds: number;
  readonly runs: number;
  /** The family's slice count those runs were made under (absent: the shard is not a sliced family's). */
  readonly slices?: number;
}

export interface RecordedDurations {
  readonly recorded: string;
  readonly shards: Readonly<Record<string, ShardDuration>>;
}

interface HistoryRow {
  readonly name: string;
  readonly tier: string;
  readonly result: string;
  readonly secs: number;
  readonly cwd: string;
  readonly id: string;
}

const isRow = (value: unknown): value is HistoryRow => {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v['name'] === 'string' &&
    typeof v['tier'] === 'string' &&
    typeof v['result'] === 'string' &&
    typeof v['secs'] === 'number' &&
    typeof v['cwd'] === 'string' &&
    typeof v['id'] === 'string'
  );
};

/** A gate run's shard name without its prefix (`t3:`, `t2:`, a batch's `bcc2:`) or its slice count (`/11`). */
export function shardName(label: string): string {
  const parts = label.split(':');
  return (parts[parts.length - 1] ?? label).replace(/\/\d+$/, '');
}

/** The slice count a sliced shard's rq name carries (t3.sh since A3.31: `capabilities-3/11`), or null. */
export function namedSlices(label: string): number | null {
  const match = /\/(\d+)$/.exec(label);
  return match === null ? null : Number(match[1]);
}

const median = (values: readonly number[]): number => {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? (sorted[mid] ?? 0) : ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2;
};

/**
 * The durations of `known` shards from history rows (passing T2/T3 runs, cache hits left out), the last `keep` runs of
 * each. A run's folder is the parent of its `cwd` (t3.sh's `$T3_ROOT/<commit>/<shard>`): the slices that ran there.
 */
export function recordDurations(
  rows: readonly unknown[],
  known: (name: string) => boolean,
  options: { readonly since?: string; readonly keep?: number } = {},
): Readonly<Record<string, ShardDuration>> {
  const keep = options.keep ?? 3;
  const usable = rows
    .filter(isRow)
    .filter(
      (row) =>
        (row.tier === 'T3' || row.tier === 'T2') &&
        row.result === 'PASS' &&
        row.secs >= 1 &&
        known(shardName(row.name)) &&
        (options.since === undefined || row.id.slice(3, 11) >= options.since.replaceAll('-', '')),
    );
  const slicesIn = new Map<string, number>();
  for (const row of usable) {
    const name = shardName(row.name);
    const family = familyOf(name);
    if (family === null) continue;
    // Named: the count itself. Older rows: the highest slice that ran in the same gate's folder.
    const slice = namedSlices(row.name) ?? (name === family.bare ? 1 : Number(name.slice(family.prefix.length)));
    const key = `${row.cwd.split('/').slice(0, -1).join('/')}|${family.name}`;
    slicesIn.set(key, Math.max(slicesIn.get(key) ?? 0, slice));
  }
  const runs = new Map<string, { seconds: number[]; slices: number[] }>();
  for (const row of usable) {
    const name = shardName(row.name);
    const family = familyOf(name);
    const entry = runs.get(name) ?? { seconds: [], slices: [] };
    entry.seconds.push(row.secs);
    if (family !== null)
      entry.slices.push(
        namedSlices(row.name) ??
          slicesIn.get(`${row.cwd.split('/').slice(0, -1).join('/')}|${family.name}`) ??
          family.defaultCount,
      );
    runs.set(name, entry);
  }
  // A family's count is the most slices any gate in the window ran it in (a re-run of one slice leaves a folder that
  // holds only that one, which says nothing about the count); only runs made under that count are used.
  const familyCount = new Map<string, number>();
  for (const [key, slices] of slicesIn) {
    const name = key.split('|')[1] ?? '';
    familyCount.set(name, Math.max(familyCount.get(name) ?? 0, slices));
  }
  // A count named in an rq row is the truth for its time: the newest one wins over the folder guess (a plan can lower it).
  for (const row of usable) {
    const family = familyOf(shardName(row.name));
    const named = namedSlices(row.name);
    if (family !== null && named !== null) familyCount.set(family.name, named);
  }
  const out: Record<string, ShardDuration> = {};
  for (const [name, entry] of [...runs].sort((a, b) => a[0].localeCompare(b[0]))) {
    const family = familyOf(name);
    const lastSlices = family === null ? undefined : familyCount.get(family.name);
    const indexes = entry.seconds.map((_, i) => i).filter((i) => family === null || entry.slices[i] === lastSlices);
    if (indexes.length === 0) continue;
    const recent = indexes.slice(-keep).map((i) => entry.seconds[i] ?? 0);
    out[name] = {
      seconds: Math.round(median(recent)),
      runs: recent.length,
      ...(family === null || lastSlices === undefined ? {} : { slices: lastSlices }),
    };
  }
  return out;
}

function main(argv: readonly string[]): number {
  const { values, positionals } = parseArgs({
    args: [...argv],
    allowPositionals: true,
    options: { history: { type: 'string' }, since: { type: 'string' }, out: { type: 'string' } },
  });
  if (positionals[0] !== 'record' || values.history === undefined) {
    process.stderr.write(
      'usage: durations.ts record --history <rq history.jsonl> [--since YYYY-MM-DD] [--out <file>]\n',
    );
    return 2;
  }
  const rows = readFileSync(values.history, 'utf8')
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line): unknown => JSON.parse(line));
  const known = (name: string): boolean =>
    familyOf(name) !== null || (/^[a-z][a-z0-9-]*$/.test(name) && KNOWN_SINGLES.has(name));
  const recorded: RecordedDurations = {
    recorded: values.since === undefined ? 'all history' : `since ${values.since}`,
    shards: recordDurations(rows, known, values.since === undefined ? {} : { since: values.since }),
  };
  const text = `${JSON.stringify(recorded, null, 2)}\n`;
  if (values.out === undefined) process.stdout.write(text);
  else writeFileSync(values.out, text);
  return 0;
}

/** The t3 shards that are not a sliced family's (scripts/t3.sh). */
export const KNOWN_SINGLES: ReadonlySet<string> = new Set([
  'generators-together',
  'generators-generate',
  'e2e-gallery-1',
  'e2e-gallery-2',
  'e2e-gallery-3',
  'e2e-cross-gallery-1',
  'e2e-cross-gallery-2',
  'e2e-cross-gallery-3',
  'e2e-visual',
  'rust',
  'windows',
  'win-tool-host',
  'win-cli',
  'win-server-code',
  'server',
  'backend',
  'browser-chromium',
  'browser-cross',
  'bundles',
  'vitals',
  'rebrand',
  'secrets',
  'static-fast',
  'static-types',
  'lint-src',
  'lint-packages',
  'lint-server',
  'lint-rest',
]);

export const FAMILY_NAMES = FAMILIES.map((family) => family.name);

if (import.meta.main) process.exitCode = main(process.argv.slice(2));
