/**
 * claude-cost-overcount — READ-ONLY. Estimates how much of the ledger's Claude Code spend is the session total Claude
 * Code restored on `--resume`, counted again as a turn's cost (the bug fixed in server/features/engines/claude-stream.ts
 * and claude-restore.ts, 2026-11-30). Nothing is written: the database is opened read-only, transcripts are only read.
 *
 * The mechanism (measured on 2.1.318): one `claude` process per turn; a resumed process continues the session's running
 * total from the last `cost-state` line of its transcript, and the old parser counted each process from 0, so the
 * first ledger row of every resumed process held that restored total on top of the turn's own cost. The later rows of
 * the same process were right (differences of the running total).
 *
 * The estimate, per agent session: its `reported_by = 'claude-code'` rows are grouped by the engine run they landed in
 * (one process per run: the run's `turn.started` to `turn.ended` events), and the first row of each run is taken to
 * hold the restored total R: the last valid `cost-state` of the engine session in that account's transcript, written
 * before the first transcript line of the run's time. The over-count is min(R, that row). Approximate where a run
 * started more than one process (counted once) or a session changed its engine session id (only the current one is
 * known, `engine_claude_sessions`).
 *
 * Usage, inside the serve container (a script on stdin):
 *   ssh apphost docker exec -i cuckcode-serve node --input-type=module-typescript - < scripts/claude-cost-overcount.ts
 * Settings by environment: OVERCOUNT_DB (default /data/cuck.db), OVERCOUNT_ACCOUNTS (default /data/engine-accounts),
 * OVERCOUNT_SESSION (one agent session id; default every session with Claude Code rows).
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

interface Row {
  readonly id: string;
  readonly session_id: string;
  readonly org_id: string;
  readonly account_id: string | null;
  readonly created_at: string;
  readonly cost_usd: number | null;
  readonly tokens: number;
}
interface Run {
  readonly session_id: string;
  readonly run_key: string;
  readonly started_at: string;
}
/** A run as the query answers it: one with an end and no start (its start aged out) has none. */
type RunRow = Omit<Run, 'started_at'> & { readonly started_at: string | null };
interface EngineSession {
  readonly session_id: string;
  readonly account_id: string;
  readonly engine_session_id: string;
}

const dbPath = process.env['OVERCOUNT_DB'] ?? '/data/cuck.db';
const accountsRoot = process.env['OVERCOUNT_ACCOUNTS'] ?? '/data/engine-accounts';
const onlySession = process.env['OVERCOUNT_SESSION'] ?? null;

const db = new DatabaseSync(dbPath, { readOnly: true });
const rows = db
  .prepare(
    `select id, session_id, org_id, account_id, created_at, cast(cost_usd as real) as cost_usd,
            input_tokens + output_tokens as tokens
       from ai_ledger
      where reported_by = 'claude-code' and session_id is not null ${onlySession === null ? '' : 'and session_id = ?'}
      order by session_id, created_at, id`,
  )
  .all(...(onlySession === null ? [] : [onlySession])) as unknown as Row[];
// One engine run per run key: its `turn.started` event to its `turn.ended` one.
const runs = db
  .prepare(
    `select session_id, run_key,
            min(case when json_extract(event, '$.type') = 'turn.started' then created_at end) as started_at
       from agent_turn_events
      where json_extract(event, '$.type') in ('turn.started', 'turn.ended')
        ${onlySession === null ? '' : 'and session_id = ?'}
      group by session_id, run_key
      order by session_id, started_at`,
  )
  .all(...(onlySession === null ? [] : [onlySession])) as unknown as RunRow[];
const engines = db
  .prepare(`select session_id, account_id, engine_session_id from engine_claude_sessions`)
  .all() as unknown as EngineSession[];
db.close();

const runsOf = new Map<string, Run[]>();
for (const { started_at, ...run } of runs)
  if (started_at !== null) runsOf.set(run.session_id, [...(runsOf.get(run.session_id) ?? []), { ...run, started_at }]);
const engineOf = new Map(engines.map((e) => [`${e.session_id}|${e.account_id}`, e.engine_session_id]));

/** A `cost-state` line Claude Code would take (its schema, roughly: a finite total in [0, 1e9]). */
function totalOf(line: string, engineSessionId: string): number | null {
  if (!line.includes('"cost-state"')) return null;
  try {
    const state = JSON.parse(line) as { type?: unknown; sessionId?: unknown; totalCostUSD?: unknown };
    const total = state.totalCostUSD;
    return state.type === 'cost-state' &&
      state.sessionId === engineSessionId &&
      typeof total === 'number' &&
      Number.isFinite(total) &&
      total >= 0 &&
      total <= 1e9
      ? total
      : null;
  } catch {
    return null;
  }
}

/** One transcript as its lines in order: each `cost-state` total, and each line's time where it has one. */
const transcripts = new Map<string, { readonly at: number | null; readonly total: number | null }[] | null>();
function transcriptOf(orgId: string, accountId: string, engineSessionId: string) {
  const key = `${orgId}|${accountId}|${engineSessionId}`;
  if (transcripts.has(key)) return transcripts.get(key) ?? null;
  const projects = join(accountsRoot, orgId, accountId, 'config', 'projects');
  let found: { readonly at: number | null; readonly total: number | null }[] | null = null;
  try {
    for (const folder of readdirSync(projects)) {
      const file = join(projects, folder, `${engineSessionId}.jsonl`);
      try {
        if (!statSync(file).isFile()) continue;
      } catch {
        continue;
      }
      found = readFileSync(file, 'utf8')
        .split('\n')
        .map((line) => {
          const stamp = /"timestamp":"([^"]+)"/.exec(line)?.[1];
          const at = stamp === undefined ? NaN : Date.parse(stamp);
          return { at: Number.isFinite(at) ? at : null, total: totalOf(line, engineSessionId) };
        });
      break;
    }
  } catch {
    found = null;
  }
  transcripts.set(key, found);
  return found;
}

/** The total a process started at `startedAt` restored: the last `cost-state` before the first line of its time. */
function restoredAt(
  lines: readonly { readonly at: number | null; readonly total: number | null }[],
  startedAt: number,
) {
  let last = 0;
  for (const line of lines) {
    if (line.at !== null && line.at >= startedAt) break;
    if (line.total !== null) last = line.total;
  }
  return last;
}

interface SessionEstimate {
  sessionId: string;
  rows: number;
  ledgerUsd: number;
  /** The restored totals counted again (each resumed run's first row). */
  overcountUsd: number;
  /** Rows of no tokens at all (almost wholly a restored total). */
  zeroTokenRowsUsd: number;
  resumedRuns: number;
  /** What runs that saved their total spent by Claude Code's own count beyond their rows (after their last result). */
  unrecordedUsd: number;
  transcriptMissing: number;
}
const round = (usd: number): number => Math.round(usd * 100) / 100;
const rowsOf = new Map<string, Row[]>();
for (const row of rows) rowsOf.set(row.session_id, [...(rowsOf.get(row.session_id) ?? []), row]);

const sessions: SessionEstimate[] = [];
for (const [sessionId, its] of rowsOf) {
  const estimate: SessionEstimate = {
    sessionId,
    rows: its.length,
    ledgerUsd: its.reduce((n, row) => n + (row.cost_usd ?? 0), 0),
    overcountUsd: 0,
    zeroTokenRowsUsd: its.filter((row) => row.tokens === 0).reduce((n, row) => n + (row.cost_usd ?? 0), 0),
    resumedRuns: 0,
    unrecordedUsd: 0,
    transcriptMissing: 0,
  };
  sessions.push(estimate);
  // Each run (process) and the rows that landed in it: from its start to the next run's (a row after its end, before
  // the next start, is its last result). Rows before the first run are left out.
  const sessionRuns = runsOf.get(sessionId) ?? [];
  let account: { orgId: string; accountId: string } | null = null;
  sessionRuns.forEach((run, at) => {
    const next = sessionRuns[at + 1]?.started_at ?? null;
    const inRun = its.filter((row) => row.created_at >= run.started_at && (next === null || row.created_at < next));
    const first = inRun[0];
    if (first?.account_id != null) account = { orgId: first.org_id, accountId: first.account_id };
    if (account === null) return;
    const engineSessionId = engineOf.get(`${sessionId}|${account.accountId}`);
    const lines =
      engineSessionId === undefined ? null : transcriptOf(account.orgId, account.accountId, engineSessionId);
    if (lines === null) {
      if (first !== undefined) estimate.transcriptMissing += 1;
      return;
    }
    const restored = restoredAt(lines, Date.parse(run.started_at));
    const ownRows = inRun.reduce((n, row) => n + (row.cost_usd ?? 0), 0) - Math.min(restored, first?.cost_usd ?? 0);
    if (first !== undefined) {
      if (restored > 0) estimate.resumedRuns += 1;
      estimate.overcountUsd += Math.min(restored, first.cost_usd ?? 0);
    }
    // The total it saved at its end (what the next run restores): known only when it saved one.
    const saved = restoredAt(lines, next === null ? Number.POSITIVE_INFINITY : Date.parse(next));
    if (saved > restored) estimate.unrecordedUsd += Math.max(0, saved - restored - ownRows);
  });
}

sessions.sort((a, b) => b.overcountUsd - a.overcountUsd);
for (const s of sessions)
  if (s.overcountUsd > 0 || s.transcriptMissing > 0 || s.unrecordedUsd > 0)
    console.log(
      JSON.stringify({
        ...s,
        ledgerUsd: round(s.ledgerUsd),
        overcountUsd: round(s.overcountUsd),
        ownRowsUsd: round(s.ledgerUsd - s.overcountUsd),
        zeroTokenRowsUsd: round(s.zeroTokenRowsUsd),
        unrecordedUsd: round(s.unrecordedUsd),
      }),
    );
const sum = (pick: (s: SessionEstimate) => number): number => round(sessions.reduce((n, s) => n + pick(s), 0));
console.log(
  JSON.stringify({
    total: true,
    sessions: sessions.length,
    rows: sum((s) => s.rows),
    ledgerUsd: sum((s) => s.ledgerUsd),
    overcountUsd: sum((s) => s.overcountUsd),
    ownRowsUsd: round(sum((s) => s.ledgerUsd) - sum((s) => s.overcountUsd)),
    zeroTokenRowsUsd: sum((s) => s.zeroTokenRowsUsd),
    unrecordedUsd: sum((s) => s.unrecordedUsd),
    transcriptMissing: sum((s) => s.transcriptMissing),
  }),
);
