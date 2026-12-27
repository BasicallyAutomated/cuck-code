/**
 * The Build Program's placement (A4g.13, kept apart from the flow as A4g.12 asks): which machine runs each of the
 * workflow's jobs. A job is one step (`plan`, `open`, `check`, `shard`, …); its CLASS says what it needs, whether it
 * follows its lane's machine, what it prefers and how urgent it is. The dispatcher queues jobs across every machine:
 *
 *  - capability fitness: a job goes only where every capability it needs is (the integration branch, git, Docker);
 *  - a lane's jobs follow the machine its tree was opened on (the tree lives there);
 *  - soft pins: a preference without a stated reason waits `spillAfterMs`, then spills to any fit machine; a pin with
 *    a reason never moves;
 *  - load-aware: a load-sensitive job starts on a machine only while its load is under the machine's quiet line;
 *  - owner-first: a person's own machine offers `presentSlots` while they are present;
 *  - memory PRESSURE, not only free memory: a machine whose pressure (Linux PSI `full avg10`) is over its line takes
 *    no new job until it falls (re-read every `pressurePollMs` while a job waits), and the timeline records it;
 *  - priority: merges first, then integration steps, then pre-flight checks, then work (a merge check outranks a
 *    pre-flight check of the same tier);
 *  - machine notes go with every job placed there.
 *
 * `idleWhileFitWaits` reads the timeline back, independent of the dispatcher, and names every moment a machine had
 * room while a job that could run there waited longer than the grace (and its soft pin's wait).
 */

export interface DispatchMachine {
  readonly id: string;
  readonly slots: number;
  readonly caps: readonly string[];
  readonly notes: readonly string[];
  readonly owner: { readonly presentSlots: number } | null;
  readonly quietLoad: number | null;
  /** The memory-pressure line (PSI `full avg10`, percent) above which it starts nothing new; absent: none. */
  readonly pressureMax?: number | null;
}

export interface JobClass {
  readonly name: string;
  readonly steps: readonly string[];
  readonly needs: readonly string[];
  /** The job runs where its lane's tree is (the first job of a lane chooses, and the choice is kept). */
  readonly followsLane: boolean;
  readonly prefer: string | null;
  /** A stated reason makes `prefer` a hard pin; without one it spills after the policy's wait. */
  readonly pinReason: string | null;
  readonly loadSensitive: boolean;
  /** Lower runs first. */
  readonly priority: number;
}

export interface DispatchPolicy {
  readonly name: string;
  readonly version: number;
  readonly classes: readonly JobClass[];
  readonly spillAfterMs: number;
  /** Admit on memory pressure (default true; false is the old free-memory-only admission). */
  readonly admitOnPressure?: boolean;
  /** How often pressure is read again while a job waits on it (default 500 ms). */
  readonly pressurePollMs?: number;
}

const job = (
  name: string,
  steps: readonly string[],
  needs: readonly string[],
  priority: number,
  extra: Partial<JobClass> = {},
): JobClass => ({
  name,
  steps,
  needs,
  priority,
  followsLane: false,
  prefer: null,
  pinReason: null,
  loadSensitive: false,
  ...extra,
});

/** The template's default: what each of the workflow's steps needs. Machines come from the project's answers. */
export const BUILD_PROGRAM_DISPATCH: DispatchPolicy = {
  name: 'build-program',
  version: 1,
  spillAfterMs: 180_000,
  classes: [
    job('merge', ['merge'], ['integration'], 0),
    job('integration', ['plan', 'sweep', 'next-base', 'gate-plan', 'close', 'measure'], ['integration'], 1),
    job('preflight', ['check', 'fix'], ['git', 'node'], 2, { followsLane: true }),
    job('gate', ['shard'], ['git', 'node'], 2, { loadSensitive: true }),
    job('lane', ['open', 'work'], ['git', 'node'], 3, { followsLane: true }),
  ],
};

export interface DispatchJob {
  readonly key: string;
  readonly stepId: string;
  readonly lane: string | null;
  readonly argv: readonly string[];
}

export interface DispatchResult {
  readonly machine: string;
  readonly exitCode: number;
  readonly output: string;
}

export type TimelineEvent =
  | {
      readonly type: 'queued';
      readonly t: number;
      readonly key: string;
      readonly stepId: string;
      readonly lane: string | null;
    }
  | { readonly type: 'started' | 'finished'; readonly t: number; readonly key: string; readonly machine: string }
  /** A machine's memory pressure crossed its line (`over`) or fell back under it. */
  | {
      readonly type: 'pressure';
      readonly t: number;
      readonly key: string;
      readonly machine: string;
      readonly value: number;
      readonly over: boolean;
    };

export interface DispatchPorts {
  exec(machine: DispatchMachine, job: DispatchJob): Promise<{ readonly exitCode: number; readonly output: string }>;
  now(): number;
  /** Where each lane's tree is: durable, so a resumed run puts a lane's jobs back on its machine. */
  readonly affinity: { get(lane: string): string | undefined; set(lane: string, machine: string): void };
  present?(machine: string): boolean;
  load?(machine: string): number;
  /** The machine's memory pressure now (PSI `full avg10`, percent). */
  pressure?(machine: string): number;
  /** Called before a job starts; a throw fails the job (an outage, a usage limit). */
  beforeStart?(job: DispatchJob): void;
  record?(event: TimelineEvent): void;
}

export const classOf = (policy: DispatchPolicy, stepId: string): JobClass =>
  policy.classes.find((item) => item.steps.includes(stepId)) ?? job('other', [stepId], [], 4);

export interface Dispatcher {
  run(job: DispatchJob): Promise<DispatchResult>;
  readonly running: () => ReadonlyMap<string, number>;
}

interface Waiting {
  readonly job: DispatchJob;
  readonly cls: JobClass;
  readonly queuedAt: number;
  readonly resolve: (result: DispatchResult) => void;
  readonly reject: (error: unknown) => void;
}

export function createDispatcher(
  machines: readonly DispatchMachine[],
  policy: DispatchPolicy,
  ports: DispatchPorts,
): Dispatcher {
  const queue: Waiting[] = [];
  const busy = new Map<string, number>(machines.map((machine) => [machine.id, 0]));
  let timer: ReturnType<typeof setTimeout> | null = null;
  const overNow = new Map<string, boolean>();
  /** Over its pressure line now; a crossing either way goes on the timeline. */
  const pressured = (machine: DispatchMachine): boolean => {
    const line = machine.pressureMax ?? null;
    if (policy.admitOnPressure === false || line === null || ports.pressure === undefined) return false;
    const value = ports.pressure(machine.id);
    const over = value > line;
    if ((overNow.get(machine.id) ?? false) !== over) {
      overNow.set(machine.id, over);
      ports.record?.({
        type: 'pressure',
        t: ports.now(),
        key: `pressure:${machine.id}`,
        machine: machine.id,
        value,
        over,
      });
    }
    return over;
  };

  const room = (machine: DispatchMachine): number => {
    const slots =
      machine.owner !== null && ports.present?.(machine.id) === true ? machine.owner.presentSlots : machine.slots;
    return slots - (busy.get(machine.id) ?? 0);
  };
  const fitNow = (waiting: Waiting, machine: DispatchMachine, now: number): boolean => {
    const { cls, job: item } = waiting;
    if (!cls.needs.every((cap) => machine.caps.includes(cap))) return false;
    if (room(machine) <= 0) return false;
    if (pressured(machine)) return false;
    if (cls.loadSensitive && machine.quietLoad !== null && (ports.load?.(machine.id) ?? 0) > machine.quietLoad)
      return false;
    const home = item.lane === null || !cls.followsLane ? undefined : ports.affinity.get(item.lane);
    if (home !== undefined) return home === machine.id;
    if (cls.prefer !== null && cls.prefer !== machine.id) {
      if (cls.pinReason !== null) return false;
      if (now < waiting.queuedAt + policy.spillAfterMs) return false;
    }
    return true;
  };
  const pump = (): void => {
    const now = ports.now();
    queue.sort((a, b) => a.cls.priority - b.cls.priority || a.queuedAt - b.queuedAt);
    for (const waiting of [...queue]) {
      const fit = machines.filter((machine) => fitNow(waiting, machine, now));
      if (fit.length === 0) continue;
      const machine = fit.reduce((best, next) => (room(next) / next.slots > room(best) / best.slots ? next : best));
      queue.splice(queue.indexOf(waiting), 1);
      start(waiting, machine);
    }
    const spills = queue
      .filter((w) => w.cls.prefer !== null && w.cls.pinReason === null)
      .map((w) => w.queuedAt + policy.spillAfterMs);
    // Pressure changes with no event to say so: while a job waits and a machine is over its line, read it again.
    if (queue.length > 0 && machines.some((machine) => overNow.get(machine.id) === true))
      spills.push(now + (policy.pressurePollMs ?? 500));
    if (timer === null && spills.length > 0) {
      timer = setTimeout(
        () => {
          timer = null;
          pump();
        },
        Math.max(10, Math.min(...spills) - now),
      );
    }
  };
  const start = (waiting: Waiting, machine: DispatchMachine): void => {
    busy.set(machine.id, (busy.get(machine.id) ?? 0) + 1);
    const { job: item } = waiting;
    const done = (): void => {
      busy.set(machine.id, (busy.get(machine.id) ?? 1) - 1);
      ports.record?.({ type: 'finished', t: ports.now(), key: item.key, machine: machine.id });
      pump();
    };
    try {
      ports.beforeStart?.(item);
    } catch (error) {
      // Refused at the door (an outage): on the timeline as a job that started and ended at once.
      busy.set(machine.id, (busy.get(machine.id) ?? 1) - 1);
      const t = ports.now();
      ports.record?.({ type: 'started', t, key: item.key, machine: machine.id });
      ports.record?.({ type: 'finished', t, key: item.key, machine: machine.id });
      waiting.reject(error);
      return;
    }
    if (item.lane !== null && waiting.cls.followsLane && ports.affinity.get(item.lane) === undefined)
      ports.affinity.set(item.lane, machine.id);
    ports.record?.({ type: 'started', t: ports.now(), key: item.key, machine: machine.id });
    ports.exec(machine, item).then(
      (result) => {
        done();
        waiting.resolve({ machine: machine.id, ...result });
      },
      (error: unknown) => {
        done();
        waiting.reject(error);
      },
    );
  };
  return {
    run(item) {
      return new Promise<DispatchResult>((resolve, reject) => {
        const queuedAt = ports.now();
        ports.record?.({ type: 'queued', t: queuedAt, key: item.key, stepId: item.stepId, lane: item.lane });
        queue.push({ job: item, cls: classOf(policy, item.stepId), queuedAt, resolve, reject });
        pump();
      });
    },
    running: () => busy,
  };
}

export interface IdleViolation {
  readonly key: string;
  readonly machine: string;
  readonly at: number;
  readonly ms: number;
}

/**
 * Every stretch longer than `graceMs` where a machine had a free slot while a job that could run there waited (past
 * its soft pin's wait). Fitness is read from the machines and the policy, and a lane's home from where its first job
 * started: nothing here trusts the dispatcher's own view.
 */
export function idleWhileFitWaits(
  events: readonly TimelineEvent[],
  machines: readonly DispatchMachine[],
  policy: DispatchPolicy,
  graceMs: number,
): readonly IdleViolation[] {
  const sorted = [...events].sort((a, b) => a.t - b.t);
  const times = [...new Set(sorted.map((event) => event.t))];
  const runs: { key: string; machine: string; from: number; to: number }[] = [];
  const starts = new Map<string, { machine: string; t: number }>();
  const homes = new Map<string, { machine: string; t: number }>();
  const queued = new Map<string, { t: number; stepId: string; lane: string | null }>();
  // Where a machine was over its memory-pressure line: it had no room then, whatever its free slots.
  const pressure: { machine: string; t: number; over: boolean }[] = [];
  for (const event of sorted) {
    if (event.type === 'pressure') pressure.push({ machine: event.machine, t: event.t, over: event.over });
    else if (event.type === 'queued') queued.set(event.key, { t: event.t, stepId: event.stepId, lane: event.lane });
    else if (event.type === 'started') {
      starts.set(event.key, { machine: event.machine, t: event.t });
      const lane = queued.get(event.key)?.lane ?? null;
      const cls = classOf(policy, queued.get(event.key)?.stepId ?? '');
      if (lane !== null && cls.followsLane && !homes.has(lane)) homes.set(lane, { machine: event.machine, t: event.t });
    } else {
      const begun = starts.get(event.key);
      if (begun !== undefined) runs.push({ key: event.key, machine: begun.machine, from: begun.t, to: event.t });
    }
  }
  const end = times.at(-1) ?? 0;
  for (const [key, begun] of starts)
    if (!runs.some((run) => run.key === key)) runs.push({ key, machine: begun.machine, from: begun.t, to: end });
  const busyAt = (machine: string, t: number): number =>
    runs.filter((run) => run.machine === machine && run.from <= t && run.to > t).length;
  const overAt = (machine: string, t: number): boolean =>
    pressure.filter((p) => p.machine === machine && p.t <= t).at(-1)?.over ?? false;
  const violations: IdleViolation[] = [];
  for (const [key, wait] of queued) {
    const cls = classOf(policy, wait.stepId);
    const until = starts.get(key)?.t ?? end;
    const allowed = wait.t + (cls.prefer !== null && cls.pinReason === null ? policy.spillAfterMs : 0);
    // A lane's home binds the jobs queued after its first job started there (that first job chose freely).
    const found = wait.lane !== null && cls.followsLane ? homes.get(wait.lane) : undefined;
    const home = found !== undefined && found.t <= wait.t ? found.machine : undefined;
    const fit = machines.filter(
      (machine) =>
        cls.needs.every((cap) => machine.caps.includes(cap)) &&
        (home === undefined || home === machine.id) &&
        (cls.pinReason === null || cls.prefer === machine.id),
    );
    const marks = [allowed, ...times.filter((t) => t > allowed && t < until)];
    for (const [index, t] of marks.entries()) {
      const next = Math.min(marks[index + 1] ?? until, until);
      if (next - t <= graceMs) continue;
      for (const machine of fit)
        if (busyAt(machine.id, t) < machine.slots && !overAt(machine.id, t))
          violations.push({ key, machine: machine.id, at: t, ms: next - t });
    }
  }
  return violations;
}
