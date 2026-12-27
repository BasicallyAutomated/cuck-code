/**
 * The scheduler replay (ledger A3.30): a recorded queue (./fixture.ts) run through the REAL scheduler, the real
 * per-machine admission and the real placement policy, on a virtual clock. Arrivals, job ends, machines coming online
 * and spill deadlines are the events; between two events nothing changes, and the stall meter (./stalls.ts) counts,
 * per waiting job, the time a machine that could run it had room.
 *
 * What a replay varies is the RULES: a rules admitter (./rules-version.ts: a fixed version, or a rollout that changes
 * mid-replay) stamps each job as it arrives, and the machines' slot holds follow the version active at the start.
 * Clients (dispatch clients) can be mixed: each job is submitted by one, and each placing client runs its own
 * scheduler over the shared machines, the way every rq process plans for its own job. A client places only a job
 * whose version it knows; one it does not know goes to a client that does (rule 2).
 */
import { Admission, type PressureReading } from '../admission.ts';
import { FleetPolicy } from '../policy-service.ts';
import { FleetScheduler, type PlacementJob, type SchedulableMachine } from '../scheduler.ts';
import {
  clientMayPlace,
  fixedRules,
  rulesFor,
  stampJob,
  type RulesAdmitter,
  type RulesClient,
  type StampedJob,
} from '../rules-version.ts';
import { defaultSlots, NO_SLOTS } from '../slots.ts';
import { PRIORITY_ORDER, type Priority } from '../admission-types.ts';
import { fits, idleRoom, StallMeter, type LineEntry, type StallReport } from './stalls.ts';
import { placementJob, type ReplayFixture, type ReplayJob } from './fixture.ts';

const GiB = 1024 ** 3;
const CALM: PressureReading = { someAvg10: 0, fullAvg10: 0, availableBytes: 512 * GiB, totalBytes: 1024 * GiB };
/** Far past any replay (and within a timer's 32-bit range): nothing retries on a real timer; the replay pumps. */
const NEVER_MS = 2_000_000_000;

export interface ReplayControl {
  /** Seconds from the fixture's start. */
  readonly atS: number;
  /** Runs at that moment (a rollout, a rollback): before the arrivals of the same second. */
  readonly run: () => Promise<void> | void;
}

export interface ReplayOptions {
  /** The rules jobs are admitted under (default: a fixed version 2). */
  readonly rules?: RulesAdmitter;
  /** The version whose slot holds the machines get (default: what `rules` stamps the first job with). */
  readonly slotsVersion?: number;
  /** Dispatch clients; default one that knows every version. Jobs are dealt to them in turn. */
  readonly clients?: readonly RulesClient[];
  readonly controls?: readonly ReplayControl[];
  /** Mutant switch: the placement policy without the jobs' needs (a replay that never models capability pins). */
  readonly modelNeeds?: boolean;
  /** Mutant switch: each client places every job it submitted, re-stamped with its OWN version. */
  readonly ignoreVersion?: boolean;
  /** Stop after this many seconds of virtual time (default: when the queue drains). */
  readonly untilS?: number;
}

export interface ReplayPlacement {
  readonly jobId: string;
  readonly machineId: string;
  readonly startMs: number;
  readonly waitedMs: number;
  readonly rulesVersion: number | null;
  readonly placedBy: string;
}

export interface ReplayResult {
  readonly placements: readonly ReplayPlacement[];
  /** Jobs never placed (the queue did not drain). */
  readonly waiting: readonly string[];
  readonly refused: readonly { readonly jobId: string; readonly reason: string }[];
  readonly endMs: number;
  readonly stalls: StallReport;
  /** Placements on a machine that lacks a need the job has (must be none: checked against the fixture, not the gate). */
  readonly unfit: readonly ReplayPlacement[];
  /** The version each job was stamped with, by job id. */
  readonly versions: Readonly<Record<string, number>>;
}

interface Queued {
  readonly job: ReplayJob;
  readonly sinceMs: number;
  /** The priority it was admitted at (its rules version's rank). */
  readonly priority: Priority;
}

interface Placer {
  readonly client: RulesClient;
  readonly scheduler: FleetScheduler;
}

export async function replay(fixture: ReplayFixture, options: ReplayOptions = {}): Promise<ReplayResult> {
  let nowMs = 0;
  const now = (): Date => new Date(nowMs);
  const admitter = options.rules ?? fixedRules(2);
  const modelNeeds = options.modelNeeds ?? true;
  const byId = new Map(fixture.jobs.map((job) => [job.id, job]));
  const policy = new FleetPolicy({ now });
  for (const rig of fixture.rigs)
    if (modelNeeds) await policy.apply({ machineId: rig.id, features: [...rig.features] }, null);
  const firstVersion = fixture.jobs[0] === undefined ? 2 : stampProbe(admitter, fixture, fixture.jobs[0]);
  const slots = rulesFor(options.slotsVersion ?? firstVersion).slots;
  const machines = fixture.rigs.map((rig) => {
    const admission = new Admission({
      machineId: rig.id,
      label: rig.id,
      reservation: { memoryBytes: rig.memoryGiB * GiB, cores: rig.cores, maxJobs: rig.slots },
      probe: () => Promise.resolve(CALM),
      now,
      pressureRetryMs: NEVER_MS,
    });
    admission.setSlots(slots === 'default' ? defaultSlots(rig.slots) : NO_SLOTS);
    const machine: SchedulableMachine = {
      id: rig.id,
      label: rig.id,
      get online() {
        return nowMs >= rig.onlineFromS * 1000;
      },
      gpu: false,
      admission,
      readPressure: () => Promise.resolve(CALM),
    };
    return { rig, machine };
  });
  const clients = options.clients ?? [{ id: 'client', knows: Number.MAX_SAFE_INTEGER, places: true }];
  const placers: Placer[] = clients
    .filter((client) => client.places)
    .map((client) => ({
      client,
      scheduler: new FleetScheduler({
        machines: () => machines.map((entry) => entry.machine),
        now,
        retryMs: NEVER_MS,
        gate: policy,
      }),
    }));
  if (placers.length === 0) throw new Error('replay: no client places jobs');

  const placements: ReplayPlacement[] = [];
  const refused: { jobId: string; reason: string }[] = [];
  const versions: Record<string, number> = {};
  const ends: { atMs: number; machineId: string; jobId: string }[] = [];
  const queued = new Map<string, Queued>();
  const arrivals = [...fixture.jobs];
  const controls = [...(options.controls ?? [])].sort((a, b) => a.atS - b.atS);
  const meter = new StallMeter();
  let dealt = 0;

  const submit = (job: ReplayJob): void => {
    const submitter = clients[dealt % clients.length] ?? clients[0];
    dealt += 1;
    const base: PlacementJob = placementJob(fixture, job, modelNeeds);
    let stamped: StampedJob;
    let placer: Placer | undefined;
    if (options.ignoreVersion === true && submitter !== undefined) {
      // The mutant: the client's own rules, whatever the hub admitted the job under.
      stamped = stampJob(base, rulesFor(Math.min(submitter.knows, Math.max(...clients.map((c) => c.knows)))));
      placer = placers.find((p) => p.client.id === submitter.id) ?? placers[0];
    } else {
      stamped = admitter.admit(base);
      placer =
        placers.find((p) => p.client.id === submitter?.id && clientMayPlace(p.client, stamped)) ??
        placers.find((p) => clientMayPlace(p.client, stamped));
    }
    versions[job.id] = stamped.rulesVersion;
    if (placer === undefined) {
      refused.push({ jobId: job.id, reason: `no client knows version ${String(stamped.rulesVersion)}` });
      return;
    }
    const by = placer.client.id;
    queued.set(job.id, { job, sinceMs: nowMs, priority: stamped.priority });
    placer.scheduler.place(stamped).then(
      (placed) => {
        const since = queued.get(job.id)?.sinceMs ?? nowMs;
        queued.delete(job.id);
        placements.push({
          jobId: job.id,
          machineId: placed.machineId,
          startMs: nowMs,
          waitedMs: nowMs - since,
          rulesVersion: stamped.rulesVersion,
          placedBy: by,
        });
        ends.push({ atMs: nowMs + job.durationS * 1000, machineId: placed.machineId, jobId: job.id });
      },
      (error: unknown) => {
        queued.delete(job.id);
        refused.push({ jobId: job.id, reason: error instanceof Error ? error.message : String(error) });
      },
    );
  };

  const settle = async (): Promise<void> => {
    for (let round = 0; round < 4; round += 1) {
      for (const placer of placers) placer.scheduler.pump();
      for (const placer of placers) await placer.scheduler.idle();
      await new Promise<void>((resolve) => setImmediate(resolve));
    }
  };

  const nextSpillMs = (): number => {
    let next = Infinity;
    for (const placer of placers)
      for (const entry of placer.scheduler.queue()) {
        const at = placer.scheduler.spillAt(entry.job, entry.since, entry.spilled);
        if (at !== null && at.getTime() > nowMs) next = Math.min(next, at.getTime());
      }
    return next;
  };

  const untilMs = options.untilS === undefined ? Infinity : options.untilS * 1000;
  const onlineCuts = fixture.rigs.map((rig) => rig.onlineFromS * 1000);
  for (;;) {
    // Everything due at `nowMs`: ends, then controls, then arrivals; then the schedulers try.
    for (const end of ends.filter((e) => e.atMs <= nowMs)) {
      machines.find((m) => m.rig.id === end.machineId)?.machine.admission.release(end.jobId);
      ends.splice(ends.indexOf(end), 1);
    }
    while (controls[0] !== undefined && controls[0].atS * 1000 <= nowMs) await controls.shift()?.run();
    while (arrivals[0] !== undefined && arrivals[0].arrivalS * 1000 <= nowMs) {
      const job = arrivals.shift();
      if (job !== undefined) submit(job);
    }
    await settle();

    const next = Math.min(
      arrivals[0] === undefined ? Infinity : arrivals[0].arrivalS * 1000,
      ...ends.map((e) => e.atMs),
      controls[0] === undefined ? Infinity : controls[0].atS * 1000,
      nextSpillMs(),
      ...onlineCuts.filter((cut) => cut > nowMs),
    );
    measure(fixture, machines, queued, meter, nowMs, Math.min(next, untilMs));
    if (next === Infinity || next > untilMs) break;
    nowMs = next;
  }
  for (const placer of placers) placer.scheduler.close();
  for (const { machine } of machines) machine.admission.close();
  const placedAt = new Map(placements.map((p) => [p.jobId, p]));
  const unfit = placements.filter((p) => {
    const job = byId.get(p.jobId);
    const rig = fixture.rigs.find((r) => r.id === p.machineId);
    return job !== undefined && rig !== undefined && !fits(rig, job);
  });
  return {
    placements,
    waiting: [...queued.keys()],
    refused,
    endMs: nowMs,
    stalls: meter.report(fixture.jobs, (job) => {
      const placed = placedAt.get(job.id);
      return { ranOn: placed?.machineId ?? null, waitedMs: placed?.waitedMs ?? nowMs - job.arrivalS * 1000 };
    }),
    unfit,
    versions,
  };
}

/** The version `admitter` would stamp now (it may be a rollout: the probe never changes its state). */
function stampProbe(admitter: RulesAdmitter, fixture: ReplayFixture, job: ReplayJob): number {
  return admitter.admit({ ...placementJob(fixture, job), id: `${job.id}:probe` }).rulesVersion;
}

/** Over [fromMs, toMs): for each waiting job, the fit machines with room for it (judged from the fixture). */
function measure(
  fixture: ReplayFixture,
  machines: readonly { readonly rig: ReplayFixture['rigs'][number]; readonly machine: SchedulableMachine }[],
  queued: ReadonlyMap<string, Queued>,
  meter: StallMeter,
  fromMs: number,
  toMs: number,
): void {
  if (!(toMs > fromMs) || toMs === Infinity) return;
  const admissionOf = new Map(machines.map(({ rig, machine }) => [rig.id, machine]));
  const line: LineEntry[] = [...queued.values()].map((entry) => ({
    job: entry.job,
    rank: PRIORITY_ORDER[entry.priority],
    sinceMs: entry.sinceMs,
  }));
  const room = idleRoom(
    line,
    fixture.rigs,
    (rig) => admissionOf.get(rig.id)?.online === true,
    (rig, entry) => {
      const spec = placementJob(fixture, entry.job);
      return admissionOf.get(rig.id)?.admission.roomFor(spec.request, queued.get(entry.job.id)?.priority) === null;
    },
    fromMs,
  );
  const idleFor = new Set<string>();
  for (const [jobId, rigs] of room) {
    meter.add(jobId, rigs, fromMs, toMs);
    for (const rig of rigs) idleFor.add(rig);
  }
  for (const rig of idleFor) meter.machineIdle(rig, fromMs, toMs);
}
