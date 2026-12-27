/**
 * The pressure ladder (DESIGN.md § Resource reservations › Pressure from outside the app; ledger A3.10). When the
 * machine is pressed by something else (its owner starts a game), the answer comes in steps before anything dies:
 *
 *   normal ──pressure──▶ tight      new admissions stop (the admission is HELD while the readings stay pressed;
 *                                   the first calm reading lets admissions go again)
 *   tight ──still, stepAfterMs──▶ shedding   the newest low-priority job is frozen (cgroup freeze, or SIGSTOP)
 *   shedding ──still, stepAfterMs──▶ stopped  only then is the frozen job stopped; still pressed later, the next
 *                                             victim is frozen (back to shedding)
 *   any ──calm for clearAfterMs──▶ normal     every job still frozen is thawed (a frozen job waits out the calm
 *                                             period, so a flapping machine does not thaw and freeze it again)
 *
 * Victims are the newest job of the lowest priority present, background before unattended. Interactive jobs (a
 * person's live session) are never frozen or stopped by the ladder: under pressure they are what the machine is for.
 *
 * Pure: `observe` takes a reading and what runs, and answers the actions; ./service.ts carries them out through the
 * machine's job control and records each as an event on the board.
 */
import type { PressurePolicy, PressureReading, Priority, RunningJob } from './admission.ts';

export type LadderStep = 'normal' | 'tight' | 'shedding' | 'stopped';

export type LadderAction =
  | { readonly kind: 'hold'; readonly someAvg10: number }
  | { readonly kind: 'release-hold' }
  | { readonly kind: 'freeze'; readonly jobId: string }
  | { readonly kind: 'thaw'; readonly jobId: string }
  | { readonly kind: 'stop'; readonly jobId: string };

export interface LadderOptions {
  readonly policy: PressurePolicy;
  /** How long a step lasts under continued pressure before the next one (default 30 s). */
  readonly stepAfterMs?: number;
  /** How long the machine must be calm before everything is let go (default 60 s). */
  readonly clearAfterMs?: number;
}

const SHED_ORDER: readonly Priority[] = ['background', 'unattended'];

/** The job the ladder takes next: the newest of the lowest priority present, never an interactive one. */
export function victimOf(running: readonly RunningJob[], spared: ReadonlySet<string>): RunningJob | null {
  for (const priority of SHED_ORDER) {
    const candidates = running
      .filter((job) => job.priority === priority && !spared.has(job.id))
      .sort((a, b) => b.admittedAt.getTime() - a.admittedAt.getTime());
    const newest = candidates[0];
    if (newest !== undefined) return newest;
  }
  return null;
}

/** Whether a reading is outside pressure (the same test admission uses). */
export function pressed(reading: PressureReading, policy: PressurePolicy): boolean {
  return (
    (reading.someAvg10 !== null && reading.someAvg10 >= policy.maxSomeAvg10) ||
    reading.availableBytes < policy.minAvailableBytes
  );
}

export class PressureLadder {
  readonly #policy: PressurePolicy;
  readonly #stepAfterMs: number;
  readonly #clearAfterMs: number;
  #step: LadderStep = 'normal';
  /** When the current step began (pressed) or when the machine last turned calm. */
  #since = 0;
  #calmSince: number | null = null;
  /** Admissions are held by the ladder right now. */
  #holding = false;
  /** Frozen by the ladder and not yet thawed or stopped. */
  readonly #frozen = new Set<string>();
  /** Stopped by the ladder (gone, or going): never picked again. */
  readonly #stopped = new Set<string>();

  constructor(options: LadderOptions) {
    this.#policy = options.policy;
    this.#stepAfterMs = options.stepAfterMs ?? 30_000;
    this.#clearAfterMs = options.clearAfterMs ?? 60_000;
  }

  get step(): LadderStep {
    return this.#step;
  }

  frozen(): ReadonlySet<string> {
    return this.#frozen;
  }

  /** A job ended (by itself or by the ladder): forget it. */
  forget(jobId: string): void {
    this.#frozen.delete(jobId);
    this.#stopped.delete(jobId);
  }

  /** One reading at `nowMs` with the jobs running: the actions to take now (often none). */
  observe(reading: PressureReading, running: readonly RunningJob[], nowMs: number): readonly LadderAction[] {
    const present = new Set(running.map((job) => job.id));
    for (const id of [...this.#frozen]) if (!present.has(id)) this.#frozen.delete(id);
    if (!pressed(reading, this.#policy)) return this.calm(nowMs);
    this.#calmSince = null;
    const someAvg10 = reading.someAvg10 ?? this.#policy.maxSomeAvg10;
    if (this.#step === 'normal') {
      this.enter('tight', nowMs);
      this.#holding = true;
      return [{ kind: 'hold', someAvg10 }];
    }
    const hold: LadderAction[] = this.#holding ? [] : [{ kind: 'hold', someAvg10 }];
    this.#holding = true;
    if (nowMs - this.#since < this.#stepAfterMs) return hold;
    return [...hold, ...this.escalate(running, nowMs)];
  }

  /** The next step under continued pressure: freeze a victim, or stop the one frozen. */
  private escalate(running: readonly RunningJob[], nowMs: number): readonly LadderAction[] {
    if (this.#step === 'tight' || this.#step === 'stopped') {
      const victim = victimOf(running, new Set([...this.#frozen, ...this.#stopped]));
      // Nothing left to take: stay, and check again a step later.
      if (victim === null) {
        this.#since = nowMs;
        return [];
      }
      this.#frozen.add(victim.id);
      this.enter('shedding', nowMs);
      return [{ kind: 'freeze', jobId: victim.id }];
    }
    // shedding, still pressed: the newest frozen job is stopped.
    const target = [...this.#frozen].at(-1);
    this.enter('stopped', nowMs);
    if (target === undefined) return [];
    this.#frozen.delete(target);
    this.#stopped.add(target);
    return [{ kind: 'stop', jobId: target }];
  }

  private calm(nowMs: number): readonly LadderAction[] {
    if (this.#step === 'normal') return [];
    // Admissions go again at once: a job waiting for the pressure to clear starts when it clears.
    const release: LadderAction[] = this.#holding ? [{ kind: 'release-hold' }] : [];
    this.#holding = false;
    this.#calmSince ??= nowMs;
    if (nowMs - this.#calmSince < this.#clearAfterMs) return release;
    const actions: LadderAction[] = [
      ...release,
      ...[...this.#frozen].map((jobId): LadderAction => ({ kind: 'thaw', jobId })),
    ];
    this.#frozen.clear();
    this.#calmSince = null;
    this.enter('normal', nowMs);
    return actions;
  }

  private enter(step: LadderStep, nowMs: number): void {
    this.#step = step;
    this.#since = nowMs;
  }
}
