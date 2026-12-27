/**
 * The fleet's core (./service.ts adds settings and the board): every machine, its admission, the scheduler, learned
 * requests, and the 1 s clock for schedules, sampling and the pressure ladder (./clock.ts; `tick()` in tests). The hub
 * host always has a reservation (half its memory and cores at start; turning it off is refused by ./service.ts AND by
 * the table fleet_hub_reserved). Other machines appear when their runner or worker connects, monitored until opted in.
 */
import type { FleetEndReason, FleetEngine, FleetMachine } from '../../../src/api/contract/index.ts';
import { HttpError } from '../../core/errors.ts';
import type { JobSpec, Reservation, RunningJob } from './admission.ts';
import { applySchedules, sampleDue, sampleMachine, type EventSink } from './clock.ts';
import { proposedReservation, readHostStats } from './host.ts';
import { commandKey, PeakTracker, type ChosenRequest } from './learned.ts';
import {
  cardOf,
  newMachine,
  readStats,
  type FleetServiceOptions,
  type JobControl,
  type MachineState,
  type StatsSource,
} from './machine.ts';
import { ensureHub, ensureMachine, listMachines, type FleetDb } from './repo.ts';
import { hubCapabilities } from './capability.ts';
import type { FleetView } from './policy-dryrun.ts';
import { FleetPolicy } from './policy-service.ts';
import { FleetScheduler, type Placed, type PlacementJob } from './scheduler.ts';
import {
  DEFAULT_ALARM_AFTER_MS,
  describeAlarm,
  describeInversion,
  idleAlarms,
  inversions,
  type AlarmMachine,
  type IdleAlarm,
  type Inversion,
} from './alarms.ts';
import { DEFAULT_PRESSURE_POLICY } from './admission.ts';
import { stopOrphan } from './controls.ts';
import { FleetNotes } from './notes.ts';
import { anyAlive, DEFAULT_ORPHAN_GRACE_MS, HeartbeatBook, OrphanWatch } from './orphans.ts';
import { loadSlots } from './slots-repo.ts';
import type { SlotPolicy } from './slots.ts';
import type { FleetAlert } from './machine.ts';
import type { RulesAdmitter } from './rules-version.ts';
import { loadSchedules, requestFor, savePeak, type FleetScheduleDb, type RequestForArgs } from './schedules-repo.ts';

export const HUB_MACHINE_ID = 'hub';
/** How often orphans, alarms and inversions are checked by the clock. */
const OPS_INTERVAL_MS = 2_000;
const RECENT_ENDS = 20;

export class FleetCore {
  protected readonly db: FleetDb & FleetScheduleDb;
  protected readonly now: () => Date;
  readonly #hubStats: StatsSource;
  readonly #hubLabel: string;
  /** A3.30: stamps each placed job with the rules version it is placed by (none: the scheduler's own rules). */
  readonly #rules: RulesAdmitter | null;
  protected readonly changed: () => void;
  readonly #timers: boolean;
  protected readonly byId = new Map<string, MachineState>();
  protected readonly beforeBoardWork: (() => Promise<void>)[] = [];
  readonly #peaks = new PeakTracker();
  protected readonly scheduler: FleetScheduler;
  /** Tags, change rules, idle-only machines and what workers reported (A3.15-A3.17). */
  readonly policy: FleetPolicy;
  protected readonly startedAt: Date;
  #clock: ReturnType<typeof setInterval> | null = null;
  #lastMinute = -1;
  #ticking = false;
  #learning: Promise<void> = Promise.resolve();
  /** A3.25: notes on each machine. */
  readonly notes: FleetNotes;
  /** A3.27: jobs whose owner died. */
  readonly orphans: OrphanWatch;
  /** A3.27: heartbeats of owners the fleet hears from directly (a hub session, a test's owner). */
  readonly heartbeats: HeartbeatBook;
  protected readonly options: FleetServiceOptions;
  readonly #alarmAfterMs: number;
  /** Alerts already raised (job + kind), until the condition clears. */
  readonly #raised = new Set<string>();
  #lastOps = 0;

  constructor(options: FleetServiceOptions) {
    this.options = options;
    this.#alarmAfterMs = options.alarmAfterMs ?? DEFAULT_ALARM_AFTER_MS;
    this.notes = new FleetNotes({
      db: options.notesDb ?? null,
      now: options.now,
      ...(options.noteRules === undefined ? {} : { rules: options.noteRules }),
      onChange: () => {
        (options.onChange ?? (() => undefined))();
      },
    });
    const graceMs = options.orphanGraceMs ?? DEFAULT_ORPHAN_GRACE_MS;
    this.heartbeats = new HeartbeatBook(options.heartbeatTtlMs ?? 30_000, () => options.now().getTime());
    this.orphans = new OrphanWatch({
      liveness: anyAlive(this.heartbeats, options.liveness ?? null),
      now: options.now,
      graceMs,
      ...(options.orphanRules === undefined ? {} : { rules: options.orphanRules }),
      ...(options.orphanStore === undefined ? {} : { store: options.orphanStore }),
      onChange: () => {
        this.changed();
      },
      event: (machine, record) => {
        this.event(machine, 'orphaned', record.jobId, { outcome: record.outcome, serves: record.serves });
      },
      stop: (machine, jobId) =>
        stopOrphan(machine, jobId, Math.round(graceMs / 1000), {
          nowMs: this.now().getTime(),
          ended: (id, end) => {
            const label = machine.admission.snapshot().running.find((job) => job.id === id)?.label ?? id;
            this.ended(machine.id, id, label, end);
          },
        }),
    });
    this.db = options.db;
    this.now = options.now;
    this.#hubStats = options.hubStats ?? (() => readHostStats());
    this.#hubLabel = options.hubLabel ?? 'This machine';
    this.#rules = options.rules ?? null;
    this.changed = options.onChange ?? (() => undefined);
    this.#timers = options.timers ?? true;
    this.startedAt = options.now();
    this.policy = new FleetPolicy({
      db: options.policyDb ?? null,
      now: options.now,
      onChange: () => {
        this.scheduler.pump();
        this.changed();
      },
    });
    this.scheduler = new FleetScheduler({
      now: this.now,
      gate: this.policy,
      ...(options.spillAfterMs === undefined ? {} : { spillAfterMs: options.spillAfterMs }),
      onEvent: (event) => {
        const from = this.byId.get(event.from);
        if (from !== undefined) this.event(from, 'spilled', event.jobId, { from: event.from });
      },
      onChange: () => {
        this.changed();
      },
      machines: () =>
        this.machines().map((machine) => ({
          id: machine.id,
          label: machine.label,
          online: machine.online,
          gpu: (machine.last?.gpus ?? []).length > 0,
          admission: machine.admission,
          readPressure: () => readStats(machine),
        })),
    });
  }

  /** Loads the machines and schedules; creates the hub host's reservation when it has none; starts the clock. */
  async start(): Promise<void> {
    const stats = await this.#hubStats();
    const hub = await ensureHub(this.db, { label: this.#hubLabel, reservation: proposedReservation(stats) });
    if (hub.reservation === null) throw new Error('the hub host has no reservation (fleet_hub_reserved was dropped?)');
    const schedules = await loadSchedules(this.db);
    await this.policy.load();
    await this.notes.load();
    // A3.27: the orphans a previous run of the hub recorded (their owners may re-attach after the restart).
    await this.orphans.restore();
    const slots: ReadonlyMap<string, SlotPolicy> =
      this.options.slotsDb === undefined ? new Map() : await loadSlots(this.options.slotsDb);
    this.policy.report(HUB_MACHINE_ID, {
      capabilities: hubCapabilities({
        os: process.platform,
        arch: process.arch,
        cores: stats.cores,
        memoryBytes: stats.totalBytes,
        gpus: stats.gpus ?? [],
      }),
    });
    for (const row of await listMachines(this.db)) {
      const state = this.state(row.id, row.label, row.isHub, row.reservation);
      state.schedule = schedules.get(row.id) ?? null;
      state.admission.setSlots(slots.get(row.id) ?? 'default');
      if (row.isHub) {
        state.stats = this.#hubStats;
        state.online = true;
        state.last = stats;
      }
    }
    this.applySchedules(true);
    if (this.#timers) {
      this.#clock = setInterval(() => void this.tick(), 1000);
      this.#clock.unref();
    }
  }

  close(): void {
    if (this.#clock !== null) clearInterval(this.#clock);
    this.#clock = null;
    this.scheduler.close();
    for (const machine of this.byId.values()) machine.admission.close();
    this.byId.clear();
  }

  /** A runner or worker connected for machine `id` (the hub's own runner maps to HUB_MACHINE_ID). */
  async attach(
    id: string,
    label: string,
    engine: FleetEngine | null,
    stats: StatsSource,
    ownerId?: string,
  ): Promise<void> {
    let machine = this.byId.get(id);
    if (machine === undefined) {
      const row = await ensureMachine(this.db, id, label);
      machine = this.state(row.id, row.label, row.isHub, row.reservation);
      machine.schedule = (await loadSchedules(this.db)).get(id) ?? null;
      const stored = this.options.slotsDb === undefined ? undefined : (await loadSlots(this.options.slotsDb)).get(id);
      machine.admission.setSlots(stored ?? 'default');
    }
    machine.engine = engine;
    machine.online = true;
    if (ownerId !== undefined) machine.ownerId = ownerId;
    if (!machine.isHub) machine.stats = stats;
    this.applySchedules(true);
    this.changed();
  }

  detach(id: string): void {
    const machine = this.byId.get(id);
    if (machine === undefined) return;
    machine.online = machine.isHub;
    if (!machine.isHub) {
      machine.engine = null;
      machine.stats = null;
      machine.control = null;
    }
    this.changed();
  }

  /** What can be done to running jobs there (freeze, thaw, stop); the ladder and the board's Stop use it. */
  setControl(machineId: string, control: JobControl | null): void {
    this.machine(machineId).control = control;
  }

  admit(machineId: string, job: JobSpec): Promise<RunningJob> {
    return this.machine(machineId).admission.admit(job);
  }

  /** A job for whichever machine fits first (the scheduler; `machineId` pins one). */
  place(job: PlacementJob): Promise<Placed> {
    // A3.30: stamped with the rules version active now, which it is placed by for as long as it waits.
    return this.scheduler.place(this.#rules?.admit(job) ?? job);
  }

  cancelPlacement(jobId: string): boolean {
    return this.scheduler.cancel(jobId);
  }

  /** Settles when the scheduler has tried everything it was asked to so far. */
  settled(): Promise<void> {
    return this.scheduler.idle();
  }

  placementQueue(): ReturnType<FleetScheduler['queue']> {
    return this.scheduler.queue();
  }

  /** What the fleet holds that a policy change could touch (the dry run reads it). */
  policyView(): FleetView {
    return {
      machines: this.machines()
        .filter((machine) => machine.online)
        .map((machine) => ({ id: machine.id })),
      running: this.machines().flatMap((machine) =>
        machine.admission.snapshot().running.map((job) => ({ id: job.id, label: job.label, machineId: machine.id })),
      ),
      queued: this.scheduler.queue().map((entry) => ({ id: entry.job.id, label: entry.job.label, job: entry.job })),
    };
  }

  adopt(machineId: string, job: JobSpec): RunningJob {
    return this.machine(machineId).admission.adopt(job);
  }

  /** A project's command's request: an override, else learned (the last peak + margin), else `fallback`. */
  requestFor(...args: RequestForArgs): Promise<ChosenRequest> {
    return requestFor(this.db, ...args);
  }

  /** A running job ended: its request is free again, and its peak is what the same command asks for next time. */
  release(machineId: string, jobId: string): void {
    const machine = this.byId.get(machineId);
    if (machine === undefined) return;
    const job = machine.admission.snapshot().running.find((running) => running.id === jobId);
    const peak = this.#peaks.take(`${machineId}/${jobId}`);
    machine.measured.delete(jobId);
    machine.ladder.forget(jobId);
    this.orphans.ended(jobId);
    this.orphans.forget(jobId);
    if (machine.admission.release(jobId)) this.scheduler.pump();
    const projectId = job?.projectId ?? null;
    const command = job?.command ?? null;
    if (projectId !== null && command !== null && peak !== null) {
      // Recorded in the background: the next run of the same command reads it; a failed write only loses a hint.
      this.#learning = this.#learning.then(() =>
        savePeak(this.db, projectId, commandKey(command), peak).catch(() => undefined),
      );
    }
  }

  /** How a job ended on its own (killed for memory, stopped when idle…): the card lists it, newest first. */
  ended(machineId: string, jobId: string, label: string, end: FleetEndReason): void {
    const machine = this.byId.get(machineId);
    if (machine === undefined) return;
    // Told twice (the ladder stopped it, then the runner reported the stop): the first one is the story.
    if (!machine.admission.snapshot().running.some((running) => running.id === jobId)) return;
    machine.recent.unshift({ id: jobId, label, end, at: this.now().toISOString() });
    machine.recent.length = Math.min(machine.recent.length, RECENT_ENDS);
    const killed = end.kind === 'oom-killed' || end.kind === 'thrash-killed';
    this.event(machine, killed ? 'killed' : 'ended', jobId, { end: end.kind });
    this.release(machineId, jobId);
  }

  /** Settles when every learned peak recorded so far is written. */
  learned(): Promise<void> {
    return this.#learning;
  }

  /** A job's measured memory (the bar's own part, and its learned peak). */
  measure(machineId: string, jobId: string, bytes: number | null): void {
    const machine = this.byId.get(machineId);
    if (machine === undefined) return;
    if (bytes === null) {
      machine.measured.delete(jobId);
      return;
    }
    machine.measured.set(jobId, bytes);
    this.#peaks.observe(`${machineId}/${jobId}`, { memoryBytes: bytes });
  }

  /** Every machine as the service holds it (./resources.ts reads it for `get_fleet_resources`). */
  machines(): readonly MachineState[] {
    return [...this.byId.values()];
  }

  machine(id: string): MachineState {
    const machine = this.byId.get(id);
    if (machine === undefined) throw new HttpError('not_found', `No machine '${id}' on the fleet board.`);
    return machine;
  }

  /** One clock tick: schedules on a new minute, then each machine's sample and ladder when its tier says so. */
  async tick(): Promise<void> {
    if (this.#ticking) return;
    this.#ticking = true;
    try {
      this.applySchedules();
      const nowMs = this.now().getTime();
      for (const machine of this.byId.values()) {
        if (sampleDue(machine, nowMs)) await this.sample(machine).catch(() => undefined);
      }
      // Orphans, alarms and inversions every few seconds (they read the state the samples just refreshed).
      if (nowMs - this.#lastOps >= OPS_INTERVAL_MS) {
        this.#lastOps = nowMs;
        await this.checkOps();
      }
    } finally {
      this.#ticking = false;
    }
  }

  /** Re-evaluates every schedule (each new minute, or at once when `force`). Running jobs are untouched. */
  applySchedules(force = false): void {
    const now = this.now();
    const minute = Math.floor(now.getTime() / 60_000);
    if (!force && minute === this.#lastMinute) return;
    this.#lastMinute = minute;
    if (applySchedules(this.byId.values(), now, this.event, force)) this.scheduler.pump();
  }

  protected async sample(machine: MachineState): Promise<void> {
    const acted = await sampleMachine(machine, {
      nowMs: this.now().getTime(),
      ended: (on, jobId, end) => {
        const label = on.admission.snapshot().running.find((running) => running.id === jobId)?.label ?? jobId;
        this.ended(on.id, jobId, label, end);
      },
    });
    if (acted) this.changed();
  }

  /** A3.26-A3.28 in one pass: orphans are judged (and stopped after their grace), alarms and inversions raised once. */
  async checkOps(): Promise<void> {
    await this.orphans.check(this.machines()).catch(() => undefined);
    // The spill clock runs on the scheduler's pump: a waiting job is tried again on every pass.
    this.scheduler.pump();
    await this.scheduler.idle();
    const nowKeys = new Set<string>();
    for (const alarm of this.idleAlarms()) {
      const key = `idle:${alarm.jobId}`;
      nowKeys.add(key);
      if (this.#raised.has(key)) continue;
      this.#raised.add(key);
      for (const verdict of alarm.idle) {
        const machine = this.byId.get(verdict.machineId);
        if (machine !== undefined)
          this.event(machine, 'idle-alarm', alarm.jobId, { blockers: verdict.blockers.map((b) => b.kind).join(',') });
      }
      this.raise({ kind: 'idle', alarm, text: describeAlarm(alarm) });
    }
    for (const inversion of this.inversions()) {
      const key = `inversion:${inversion.waiting.id}:${inversion.holder.id}`;
      nowKeys.add(key);
      if (this.#raised.has(key)) continue;
      this.#raised.add(key);
      const machine = this.byId.get(inversion.machineId);
      if (machine !== undefined)
        this.event(machine, 'inversion', inversion.waiting.id, {
          waiting: inversion.waiting.label,
          holder: inversion.holder.label,
        });
      this.raise({
        kind: 'inversion',
        inversion,
        text: describeInversion(inversion, machine?.label ?? inversion.machineId),
      });
    }
    // A cleared condition may be raised again if it comes back.
    for (const key of [...this.#raised]) if (!nowKeys.has(key)) this.#raised.delete(key);
  }

  /** A3.26: work waiting while a machine that could run it sits idle, with every reason per idle machine. */
  idleAlarms(): readonly IdleAlarm[] {
    return idleAlarms({
      queue: this.scheduler.queue(),
      machines: this.alarmMachines(),
      gate: this.policy,
      pressure: DEFAULT_PRESSURE_POLICY,
      nowMs: this.now().getTime(),
      alarmAfterMs: this.#alarmAfterMs,
      spillAt: (job, since, spilled) => this.scheduler.spillAt(job, since, spilled),
    });
  }

  /** A3.28: urgent jobs waiting behind lower-priority holders, both named. */
  inversions(): readonly Inversion[] {
    const machines = this.alarmMachines();
    const byId = new Map(machines.map((machine) => [machine.id, machine]));
    return inversions({
      queue: this.scheduler.queue(),
      machines,
      gate: this.policy,
      candidates: (entry) =>
        this.scheduler.eligible(entry.job, true, entry.spilled).flatMap((machine) => byId.get(machine.id) ?? []),
    });
  }

  private alarmMachines(): readonly AlarmMachine[] {
    return this.machines().map((machine) => ({
      id: machine.id,
      label: machine.label,
      online: machine.online,
      admission: machine.admission,
      last: machine.last,
    }));
  }

  private raise(alert: FleetAlert): void {
    try {
      this.options.onAlert?.(alert);
    } catch {
      // An alert that cannot be filed must not stop the clock; the board still shows it.
    }
  }

  protected readonly event: EventSink = (machine, kind, jobId, detail) => {
    machine.history.event({ atMs: this.now().getTime(), kind, jobId, detail });
    this.changed();
  };

  protected machineOr404(machineId: string): MachineState {
    const machine = this.byId.get(machineId);
    if (machine === undefined) throw new HttpError('not_found', 'No such machine.');
    return machine;
  }

  protected card(machine: MachineState): FleetMachine {
    return cardOf(machine, this.now().getTime());
  }

  private state(id: string, label: string, isHub: boolean, reservation: Reservation | null): MachineState {
    const existing = this.byId.get(id);
    if (existing !== undefined) return existing;
    const machine = newMachine({
      id,
      label,
      isHub,
      reservation,
      now: this.now,
      onChange: () => {
        this.changed();
      },
    });
    this.byId.set(id, machine);
    return machine;
  }
}
