/**
 * Keeping the machines busy, and changing the process only on evidence (the lead's BUILD-PROGRAM-TEMPLATE § 0b):
 *
 *  - `nextBase`: the NEXT wave's integration branch is cut as soon as its lines' dependencies in this wave are
 *    merged, not when this wave closes, so the next wave's lanes can start hours earlier; this wave's later merges
 *    flow into it at each of its batches' first step (`flowIn`, called by the merge).
 *  - `measure`: before anyone changes the process, the program's own job history (the dispatcher's timeline,
 *    `<git common dir>/build-program/timeline.jsonl`) is split into running and queued time, and the steps' running
 *    time into coding, testing and building, with waiting as the queued time. Saved under `measurements/`.
 *  - `propose`: a process change is recorded only with a measurement newer than the last change (it names it);
 *    without one it is refused. [The breakdown found the real sink in minutes; the guesses before it did not.]
 *
 * Self-contained like the rest of this folder: `node:*` only.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { BuildProgramConfig } from './config.ts';
import { branchExists, git, gitTry, head, readState, stateDir, updateState } from './git.ts';
import { parseLedger } from './ledger.ts';

const ID = ['-c', 'user.name=Build Program', '-c', 'user.email=build-program@localhost'];

/** Every line of the next wave whose dependencies inside this wave are not all merged or done yet. */
function blockingLines(root: string, config: BuildProgramConfig, wave: string): readonly string[] {
  const lines = parseLedger(readFileSync(path.join(root, config.ledger), 'utf8'));
  const merged = new Set(readState(root).merged.flatMap((record) => record.lines));
  const here = new Map(lines.filter((line) => line.wave === config.wave).map((line) => [line.id, line]));
  const deps = lines.filter((line) => line.wave === wave).flatMap((line) => line.deps);
  return [...new Set(deps.filter((dep) => here.has(dep) && !here.get(dep)?.done && !merged.has(dep)))];
}

/**
 * Cuts the next wave's base when its dependencies here are merged (`early`, the default), or at the close when
 * `atClose` (the late cut, what the soft rule replaces). Safe to run again: a branch already cut is reported as it is.
 */
export function nextBase(root: string, config: BuildProgramConfig, atClose: boolean) {
  const next = config.nextWave;
  if (next === null) return { planned: false };
  const state = readState(root);
  if (branchExists(root, next.integration))
    return { planned: true, cut: false, integration: next.integration, at: state.nextBase?.at ?? null };
  const waiting = blockingLines(root, config, next.wave);
  if (waiting.length > 0 || (!atClose && !next.early))
    return { planned: true, cut: false, integration: next.integration, waitingOn: waiting, early: next.early };
  const at = head(root, config.integration);
  const lines = parseLedger(readFileSync(path.join(root, config.ledger), 'utf8'));
  const merged = new Set(state.merged.flatMap((record) => record.lines));
  const unmerged = lines
    .filter((line) => line.wave === config.wave && !line.done && !merged.has(line.id))
    .map((line) => line.id);
  // Written before the branch, so a re-run after a kill reads where it was cut.
  updateState(root, () => ({ nextBase: { wave: next.wave, integration: next.integration, at, unmerged, atClose } }));
  git(root, ['branch', next.integration, at]);
  return { planned: true, cut: true, integration: next.integration, at, unmerged, atClose };
}

/** The previous wave's later merges, merged into this integration branch first (a batch's first step). */
export function flowIn(root: string, config: BuildProgramConfig): string | null {
  const upstream = config.upstream;
  if (upstream === null || !branchExists(root, upstream)) return null;
  if (gitTry(root, ['merge-base', '--is-ancestor', upstream, 'HEAD']).ok) return null;
  git(root, [...ID, 'merge', '-q', '--no-ff', '-m', `flow in: ${upstream}`, upstream]);
  return head(root);
}

export interface TimelineRow {
  readonly type: string;
  readonly t: number;
  readonly key: string;
  readonly stepId?: string;
  readonly run?: number;
}

/** What a step's running time counts as: the people-facing split (agents code, test, build; queued is waiting). */
export const STEP_KINDS: Readonly<Record<string, 'coding' | 'testing' | 'building'>> = {
  open: 'coding',
  work: 'coding',
  fix: 'coding',
  check: 'testing',
  shard: 'testing',
  plan: 'building',
  sweep: 'building',
  merge: 'building',
  'next-base': 'building',
  'gate-plan': 'building',
  close: 'building',
  measure: 'building',
};

export interface Measurement {
  readonly id: string;
  readonly at: number;
  readonly jobs: number;
  readonly runningMs: number;
  readonly queuedMs: number;
  /** Queued time over running time (3.6 on this product's build before speed first). */
  readonly queuedPerRunning: number;
  readonly split: {
    readonly coding: number;
    readonly testing: number;
    readonly building: number;
    readonly waiting: number;
  };
  /** The largest share of the split: where a change would help most. */
  readonly sink: string;
}

/** Splits a timeline (every finished job: queued → started → finished) into running and queued time. */
export function measureTimeline(rows: readonly TimelineRow[], at: number, id: string): Measurement {
  const byJob = new Map<string, { queued?: number; started?: number; finished?: number; stepId?: string }>();
  for (const row of rows) {
    const job = `${String(row.run ?? 0)}:${row.key}`;
    const entry = byJob.get(job) ?? {};
    if (row.type === 'queued')
      byJob.set(job, { ...entry, queued: row.t, ...(row.stepId === undefined ? {} : { stepId: row.stepId }) });
    else if (row.type === 'started') byJob.set(job, { ...entry, started: row.t });
    else if (row.type === 'finished') byJob.set(job, { ...entry, finished: row.t });
  }
  const split = { coding: 0, testing: 0, building: 0, waiting: 0 };
  let jobs = 0;
  let runningMs = 0;
  let queuedMs = 0;
  for (const entry of byJob.values()) {
    if (entry.queued === undefined || entry.started === undefined || entry.finished === undefined) continue;
    jobs += 1;
    const ran = Math.max(0, entry.finished - entry.started);
    const waited = Math.max(0, entry.started - entry.queued);
    runningMs += ran;
    queuedMs += waited;
    split[STEP_KINDS[entry.stepId ?? ''] ?? 'building'] += ran;
    split.waiting += waited;
  }
  const sink = Object.entries<number>(split).reduce((best, next) => (next[1] > best[1] ? next : best))[0];
  return {
    id,
    at,
    jobs,
    runningMs,
    queuedMs,
    queuedPerRunning: runningMs === 0 ? 0 : Math.round((queuedMs / runningMs) * 100) / 100,
    split,
    sink,
  };
}

const measurementsDir = (root: string): string => path.join(stateDir(root), 'measurements');

export function readTimeline(root: string): readonly TimelineRow[] {
  const file = path.join(stateDir(root), 'timeline.jsonl');
  if (!existsSync(file)) return [];
  return readFileSync(file, 'utf8')
    .split('\n')
    .filter((line) => line.trim() !== '')
    .flatMap((line) => {
      try {
        return [JSON.parse(line) as TimelineRow];
      } catch {
        return [];
      }
    });
}

/** Measures the program's job history now and saves it; the newest measurement is what `propose` reads. */
export function measure(root: string) {
  const dir = measurementsDir(root);
  mkdirSync(dir, { recursive: true });
  const at = Date.now();
  const id = `m${String(readdirSync(dir).filter((name) => name.endsWith('.json')).length + 1)}`;
  const measured = measureTimeline(readTimeline(root), at, id);
  writeFileSync(path.join(dir, `${id}.json`), `${JSON.stringify(measured, null, 2)}\n`);
  return measured;
}

function latestMeasurement(root: string): Measurement | null {
  const dir = measurementsDir(root);
  if (!existsSync(dir)) return null;
  const all = readdirSync(dir)
    .filter((name) => name.endsWith('.json'))
    .map((name) => JSON.parse(readFileSync(path.join(dir, name), 'utf8')) as Measurement)
    .sort((a, b) => a.at - b.at);
  return all.at(-1) ?? null;
}

/**
 * A proposed process change ("8 slots on the main machine"), recorded with the measurement it rests on. Refused
 * when the config wants a measurement first and none is newer than the last change.
 */
export function propose(root: string, config: BuildProgramConfig, change: string) {
  if (change.trim() === '') throw new Error('a process change says what it changes');
  const state = readState(root);
  const last = state.changes.at(-1) ?? null;
  const measured = latestMeasurement(root);
  const fresh = measured !== null && (last === null || measured.at > last.at);
  if (config.measureBeforeChange && !fresh)
    throw new Error(
      `measure before changing the process: no measurement newer than ${last === null ? 'the start' : `the last change (${last.change})`}; run \`bp measure\` first`,
    );
  const basis = fresh ? measured : null;
  const record = { change: change.trim(), at: Date.now(), measurement: basis?.id ?? null };
  updateState(root, (now) => ({ changes: [...now.changes, record] }));
  return { recorded: true, ...record, sink: basis?.sink ?? null };
}
