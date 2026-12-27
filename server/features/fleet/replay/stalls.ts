/**
 * Idle-while-waiting stalls (ledger A3.30, the measure of A3.26's alarm): a job that waits while a machine that could
 * run it sits with room for it. "Could run it" is judged here from the FIXTURE (the machine is online, declares every
 * feature the job needs, and has the slot and the memory), never through the scheduler's own gate, so a replay whose
 * gate is wrong cannot hide its stalls. A job is STALLED once that idle wait passes `stallAfterMs`: the default, 5
 * minutes, is longer than a soft pin's spill wait (3 minutes), so a rule that spills does not count against itself.
 *
 * Room is not idle when it is KEPT: a job ahead of this one in line (higher priority, or the same and older) that has
 * waited 10 minutes or more, could run on that machine and has no room there yet is draining the machine, the way a
 * slot hold keeps room (A3.28). That is judged here too, with the same fixed time for every rules version.
 */
import { PRIORITY_ORDER } from '../admission-types.ts';
import { priorityOf, type ReplayFixture, type ReplayJob, type ReplayRig } from './fixture.ts';

export const DEFAULT_STALL_AFTER_MS = 5 * 60_000;
/** How long a job waits before the room it needs on a machine counts as kept for it (for every rules version). */
export const KEPT_FOR_OLDER_AFTER_MS = 10 * 60_000;

/** One waiting job as the meter orders the line: rank (priority order), then since when it waits. */
export interface LineEntry {
  readonly job: ReplayJob;
  readonly rank: number;
  readonly sinceMs: number;
}

/**
 * The fit machines with room for each waiting job, less the room kept for an older job ahead of it. `roomFor` says
 * whether a job has room on a machine now.
 */
export function idleRoom(
  line: readonly LineEntry[],
  rigs: readonly ReplayRig[],
  online: (rig: ReplayRig) => boolean,
  roomFor: (rig: ReplayRig, entry: LineEntry) => boolean,
  nowMs: number,
): ReadonlyMap<string, readonly string[]> {
  const ordered = [...line].sort(
    (a, b) => a.rank - b.rank || a.sinceMs - b.sinceMs || a.job.id.localeCompare(b.job.id),
  );
  const kept = new Set<string>();
  const out = new Map<string, readonly string[]>();
  for (const entry of ordered) {
    const fit = rigs.filter((rig) => online(rig) && fits(rig, entry.job));
    out.set(
      entry.job.id,
      fit.filter((rig) => !kept.has(rig.id) && roomFor(rig, entry)).map((rig) => rig.id),
    );
    if (nowMs - entry.sinceMs >= KEPT_FOR_OLDER_AFTER_MS)
      for (const rig of fit) if (!roomFor(rig, entry)) kept.add(rig.id);
  }
  return out;
}

export interface StalledJob {
  readonly id: string;
  readonly label: string;
  readonly pin: string | null;
  /** Where it ran (the replay's machine, or the recorded one). */
  readonly ranOn: string | null;
  readonly waitedMs: number;
  /** How long a fit machine had room for it while it waited. */
  readonly idleMs: number;
  /** The fit machines that had room, and for how long each. */
  readonly idleOn: Readonly<Record<string, number>>;
  /** When the stall began (ms from the fixture's start): the first moment a fit machine had room. */
  readonly fromMs: number;
}

export interface StallReport {
  readonly stalled: readonly StalledJob[];
  /** Per machine, the minutes it had room while a job it could run waited (counted once per machine and moment). */
  readonly idleMachineMs: Readonly<Record<string, number>>;
}

/** Accumulates idle waits over the intervals a replay (or a recorded timeline) holds constant. */
export class StallMeter {
  readonly #waits = new Map<string, { idleMs: number; idleOn: Map<string, number>; fromMs: number | null }>();
  readonly #idleMachine = new Map<string, number>();

  /** Over [fromMs, toMs), `job` waited while `rigs` had room for it. */
  add(jobId: string, rigs: readonly string[], fromMs: number, toMs: number): void {
    if (rigs.length === 0 || toMs <= fromMs) return;
    const entry = this.#waits.get(jobId) ?? { idleMs: 0, idleOn: new Map<string, number>(), fromMs: null };
    entry.idleMs += toMs - fromMs;
    entry.fromMs ??= fromMs;
    for (const rig of rigs) entry.idleOn.set(rig, (entry.idleOn.get(rig) ?? 0) + toMs - fromMs);
    this.#waits.set(jobId, entry);
  }

  /** Over [fromMs, toMs), `rig` had room while some job it could run waited. */
  machineIdle(rig: string, fromMs: number, toMs: number): void {
    if (toMs > fromMs) this.#idleMachine.set(rig, (this.#idleMachine.get(rig) ?? 0) + toMs - fromMs);
  }

  report(
    jobs: readonly ReplayJob[],
    outcome: (job: ReplayJob) => { readonly ranOn: string | null; readonly waitedMs: number },
    stallAfterMs = DEFAULT_STALL_AFTER_MS,
  ): StallReport {
    const stalled: StalledJob[] = [];
    for (const job of jobs) {
      const entry = this.#waits.get(job.id);
      if (entry === undefined || entry.idleMs <= stallAfterMs) continue;
      const { ranOn, waitedMs } = outcome(job);
      stalled.push({
        id: job.id,
        label: job.label,
        pin: job.pin,
        ranOn,
        waitedMs,
        idleMs: entry.idleMs,
        idleOn: Object.fromEntries(entry.idleOn),
        fromMs: entry.fromMs ?? 0,
      });
    }
    stalled.sort((a, b) => b.idleMs - a.idleMs || a.id.localeCompare(b.id));
    return { stalled, idleMachineMs: Object.fromEntries(this.#idleMachine) };
  }
}

/** Whether `rig` declares every need of `job` (the fixture's own judgement of fitness). */
export const fits = (rig: ReplayRig, job: ReplayJob): boolean => job.needs.every((need) => rig.features.includes(need));

/**
 * The stalls of what really happened (the fixture's `ran`): over each job's recorded wait, the fit machines whose
 * recorded jobs left a slot and the memory free.
 */
export function recordedStalls(fixture: ReplayFixture, stallAfterMs = DEFAULT_STALL_AFTER_MS): StallReport {
  const runs = fixture.jobs
    .filter((job) => job.ran !== null)
    .map((job) => ({ job, rig: job.ran?.rig ?? '', startMs: (job.ran?.startS ?? 0) * 1000 }))
    .map((run) => ({ ...run, endMs: run.startMs + run.job.durationS * 1000 }));
  const cuts = new Set<number>();
  for (const run of runs) cuts.add(run.startMs).add(run.endMs);
  for (const job of fixture.jobs) cuts.add(job.arrivalS * 1000);
  for (const rig of fixture.rigs) cuts.add(rig.onlineFromS * 1000);
  const times = [...cuts].sort((a, b) => a - b);
  const meter = new StallMeter();
  for (let i = 0; i + 1 < times.length; i += 1) {
    const from = times[i] ?? 0;
    const to = times[i + 1] ?? 0;
    const load = new Map<string, { jobs: number; memGiB: number }>();
    for (const run of runs) {
      if (run.startMs > from || run.endMs <= from) continue;
      const used = load.get(run.rig) ?? { jobs: 0, memGiB: 0 };
      load.set(run.rig, { jobs: used.jobs + 1, memGiB: used.memGiB + run.job.memGiB });
    }
    const line: LineEntry[] = runs
      .filter((run) => run.job.arrivalS * 1000 <= from && run.startMs > from)
      .map((run) => ({ job: run.job, rank: PRIORITY_ORDER[priorityOf(run.job)], sinceMs: run.job.arrivalS * 1000 }));
    const room = idleRoom(
      line,
      fixture.rigs,
      (rig) => rig.onlineFromS * 1000 <= from,
      (rig, entry) => {
        const used = load.get(rig.id) ?? { jobs: 0, memGiB: 0 };
        return used.jobs < rig.slots && used.memGiB + entry.job.memGiB <= rig.memoryGiB;
      },
      from,
    );
    const idleFor = new Set<string>();
    for (const [jobId, rigs] of room) {
      meter.add(jobId, rigs, from, to);
      for (const rig of rigs) idleFor.add(rig);
    }
    for (const rig of idleFor) meter.machineIdle(rig, from, to);
  }
  return meter.report(
    fixture.jobs,
    (job) => ({
      ranOn: job.ran?.rig ?? null,
      waitedMs: ((job.ran?.startS ?? job.arrivalS) - job.arrivalS) * 1000,
    }),
    stallAfterMs,
  );
}
