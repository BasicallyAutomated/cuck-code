/**
 * The scheduler's rules as versioned data (ledger A3.30; DESIGN.md § Build operations › The dispatcher). A change to
 * who goes next is a new VERSION here, never an edit in place, because the hub is not the only reader: a dispatch
 * client or a worker started before the change still runs the code it started with, and on 2026-11-15 an older client
 * read a newer client's soft pin as a hard one and both sat waiting.
 *
 * Three rules make a version change safe:
 *   1. A job is STAMPED with the version active when it is admitted, and is placed by that version for as long as it
 *      waits (`stampJob`): its pin's spill time and the rank it queues at travel with the job, so every reader of the
 *      queue, old or new, computes the same order from the queue alone.
 *   2. A client decides only for jobs whose version it knows (`clientMayPlace`), and a version is rolled out only
 *      while every connected placing client knows it (`RulesRollout.rollOut` names the ones that do not).
 *   3. A rollout changes NEW jobs only; one command (`rules-version-cli.ts rollback`) puts the previous version back
 *      for every job admitted after it, and never re-stamps a job already waiting.
 *
 * A machine's slot holds (A3.28) are its own setting; a version only names the default the replay and a new machine
 * get (`slots`). Proof: scripts/verify/scheduler-replay.ts (server/features/fleet/replay/).
 */
import { PRIORITY_ORDER, type Priority } from './admission-types.ts';
import { DEFAULT_SPILL_AFTER_MS, type PlacementJob } from './scheduler.ts';

export interface FleetRules {
  readonly version: number;
  /** A short name for the board and the CLI. */
  readonly name: string;
  /** What changed against the version before it, in a sentence. */
  readonly summary: string;
  /** How long a pin with no stated reason waits for its machine before any fit machine may take it; null: never. */
  readonly spillAfterMs: number | null;
  /** The slot holds a machine gets by default: the kept and interactive slots (`default`), or none. */
  readonly slots: 'default' | 'none';
  /** Unblocking work queues ahead of everything; without it, it queues as interactive work. */
  readonly unblockingFirst: boolean;
  /**
   * What a job waiting for room keeps its place on: the whole queue (every job behind it waits), or only the machines
   * it could use (a job behind it may take a machine it cannot: ./scheduler.ts `holdsLine`).
   */
  readonly holdsLine: 'queue' | 'machines';
  /** Under `machines`: how long a waiting job lets others pass before its machines are kept for it (0: at once). */
  readonly keepLineAfterMs: number;
}

/** Every version the code knows, oldest first. Never edit a shipped entry: add a version. */
/** Rules 3: a waiting job lets the jobs behind it pass for this long before its machines drain for it. */
export const KEEP_LINE_AFTER_MS = 10 * 60_000;

export const FLEET_RULES: readonly FleetRules[] = [
  {
    version: 1,
    name: 'hard pins',
    summary: 'Every pin is kept, stated or not; no slot is held back; unblocking work queues as interactive.',
    spillAfterMs: null,
    slots: 'none',
    unblockingFirst: false,
    holdsLine: 'queue',
    keepLineAfterMs: 0,
  },
  {
    version: 2,
    name: 'soft pins and kept slots',
    summary:
      'A pin with no stated reason spills to any fit machine after 3 minutes; machines keep a slot for unblocking ' +
      'work and one for interactive checks; unblocking work goes first.',
    spillAfterMs: DEFAULT_SPILL_AFTER_MS,
    slots: 'default',
    unblockingFirst: true,
    holdsLine: 'queue',
    keepLineAfterMs: 0,
  },
  {
    version: 3,
    name: 'a waiting job keeps its place only where it could run',
    summary:
      'As version 2, but a job waiting for room keeps its place only on the machines it could use, and only after ' +
      '10 minutes: until then, and on every other machine, the jobs behind it may go first (the 2026-11-15/16 ' +
      'replay: version 2 left machines idle behind such a job).',
    spillAfterMs: DEFAULT_SPILL_AFTER_MS,
    slots: 'default',
    unblockingFirst: true,
    holdsLine: 'machines',
    keepLineAfterMs: KEEP_LINE_AFTER_MS,
  },
];

export const LATEST_RULES_VERSION = Math.max(...FLEET_RULES.map((rules) => rules.version));

export function rulesFor(version: number): FleetRules {
  const rules = FLEET_RULES.find((candidate) => candidate.version === version);
  if (rules === undefined) throw new Error(`No fleet rules version ${String(version)}.`);
  return rules;
}

export const isKnownVersion = (version: number): boolean => FLEET_RULES.some((rules) => rules.version === version);

/** A job as admitted: the version it is placed by, and what that version says about its pin. */
export type StampedJob<J extends PlacementJob = PlacementJob> = J & {
  readonly rulesVersion: number;
  readonly spillAfterMs: number | null;
  readonly holdsLine: 'queue' | 'machines';
  readonly keepLineAfterMs: number;
};

/** The priority `rules` queues a job of `priority` at. */
export function rankedPriority(rules: FleetRules, priority: Priority): Priority {
  return priority === 'unblocking' && !rules.unblockingFirst ? 'interactive' : priority;
}

/** Stamps `job` with `rules` (rule 1). A job already stamped keeps its version: admission happens once. */
export function stampJob<J extends PlacementJob>(job: J, rules: FleetRules): StampedJob<J> {
  const stamped = job as Partial<StampedJob<J>>;
  if (typeof stamped.rulesVersion === 'number') return job as StampedJob<J>;
  return {
    ...job,
    priority: rankedPriority(rules, job.priority),
    rulesVersion: rules.version,
    spillAfterMs: rules.spillAfterMs,
    holdsLine: rules.holdsLine,
    keepLineAfterMs: rules.keepLineAfterMs,
  };
}

/**
 * Who goes next among waiting jobs: the rank their OWN version gave them at admission (the stamped priority), then
 * the order they arrived in. Every client computes it from the queue alone, so two clients of different versions
 * order the same jobs the same way (the scheduler's queue sorts by exactly this: ./scheduler.ts `place`).
 */
export function lineOrder(
  a: { readonly priority: Priority; readonly seq: number },
  b: { readonly priority: Priority; readonly seq: number },
): number {
  return PRIORITY_ORDER[a.priority] - PRIORITY_ORDER[b.priority] || a.seq - b.seq;
}

/** A dispatch client or a worker, with the newest rules version its code implements. */
export interface RulesClient {
  readonly id: string;
  readonly knows: number;
  /** Whether it makes placement decisions (a dispatch client that plans) or only runs what it is given. */
  readonly places: boolean;
}

/** Rule 2: a client decides only for a job whose version its code knows. */
export const clientMayPlace = (client: RulesClient, job: { readonly rulesVersion: number }): boolean =>
  client.places && job.rulesVersion <= client.knows;

/** The placing clients that do not know `version` (a rollout to it waits for them). */
export function clientsBehind(clients: readonly RulesClient[], version: number): readonly RulesClient[] {
  return clients.filter((client) => client.places && client.knows < version);
}

/** Anything that admits a job for the scheduler (./core.ts takes one): the rollout, or a fixed version. */
export interface RulesAdmitter {
  admit<J extends PlacementJob>(job: J): StampedJob<J>;
}

/** A fixed version (a replay, a test): every job admitted under it. */
export const fixedRules = (version: number): RulesAdmitter => {
  const rules = rulesFor(version);
  return { admit: (job) => stampJob(job, rules) };
};
