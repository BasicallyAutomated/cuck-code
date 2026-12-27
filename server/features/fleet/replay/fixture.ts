/**
 * A recorded queue for the scheduler replay (ledger A3.30): machines with their slots, memory and declared features,
 * and the jobs that arrived, with when, for how long, how much memory, what they need of a machine and which machine
 * they named. The real one is tests/fixtures/queue-replay/2026-11-15-16.json (anonymised: rig-a/b/c, no paths, hosts
 * or commands). `ran` is what really happened (where and when it started), the record a replay is compared with.
 */
import { readFileSync } from 'node:fs';
import type { Priority } from '../admission-types.ts';
import type { PlacementJob } from '../scheduler.ts';

export interface ReplayRig {
  readonly id: string;
  readonly slots: number;
  readonly memoryGiB: number;
  readonly cores: number;
  /** What the machine declares it has (`docker`, `git-history`, …): the policy's features (./policy.ts). */
  readonly features: readonly string[];
  /** When it came online, in seconds from the fixture's start. */
  readonly onlineFromS: number;
}

export interface ReplayJob {
  readonly id: string;
  readonly label: string;
  /** The dispatcher tier it was submitted at (T0–T3, other). */
  readonly tier: string;
  readonly arrivalS: number;
  readonly durationS: number;
  readonly memGiB: number;
  readonly needs: readonly string[];
  /** The machine it named (null: the scheduler's choice). */
  readonly pin: string | null;
  /** What happened: the machine and the start, seconds from the fixture's start. */
  readonly ran: { readonly rig: string; readonly startS: number } | null;
}

export interface ReplayFixture {
  readonly about: string;
  readonly start: string;
  readonly rigs: readonly ReplayRig[];
  readonly jobs: readonly ReplayJob[];
}

const GiB = 1024 ** 3;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;
const isStrings = (value: unknown): value is readonly string[] =>
  Array.isArray(value) && value.every((item) => typeof item === 'string');
const isCount = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0;

function rigOf(value: unknown, at: string): ReplayRig {
  if (
    !isRecord(value) ||
    typeof value['id'] !== 'string' ||
    !isCount(value['slots']) ||
    !isCount(value['memoryGiB']) ||
    !isCount(value['cores']) ||
    !isStrings(value['features']) ||
    !isCount(value['onlineFromS'])
  )
    throw new Error(`replay fixture: ${at} is not a rig`);
  return {
    id: value['id'],
    slots: value['slots'],
    memoryGiB: value['memoryGiB'],
    cores: value['cores'],
    features: value['features'],
    onlineFromS: value['onlineFromS'],
  };
}

function ranOf(value: unknown, at: string): ReplayJob['ran'] {
  if (value === null || value === undefined) return null;
  if (!isRecord(value) || typeof value['rig'] !== 'string' || !isCount(value['startS']))
    throw new Error(`replay fixture: ${at}.ran is not a run`);
  return { rig: value['rig'], startS: value['startS'] };
}

function jobOf(value: unknown, at: string): ReplayJob {
  if (
    !isRecord(value) ||
    typeof value['id'] !== 'string' ||
    typeof value['label'] !== 'string' ||
    typeof value['tier'] !== 'string' ||
    !isCount(value['arrivalS']) ||
    !isCount(value['durationS']) ||
    !isCount(value['memGiB']) ||
    !isStrings(value['needs']) ||
    !(value['pin'] === null || typeof value['pin'] === 'string')
  )
    throw new Error(`replay fixture: ${at} is not a job`);
  return {
    id: value['id'],
    label: value['label'],
    tier: value['tier'],
    arrivalS: value['arrivalS'],
    durationS: value['durationS'],
    memGiB: value['memGiB'],
    needs: value['needs'],
    pin: value['pin'],
    ran: ranOf(value['ran'], at),
  };
}

export function parseFixture(text: string): ReplayFixture {
  const value: unknown = JSON.parse(text);
  if (!isRecord(value) || !Array.isArray(value['rigs']) || !Array.isArray(value['jobs']))
    throw new Error('replay fixture: no rigs or jobs');
  const rigs = value['rigs'].map((rig, index) => rigOf(rig, `rigs[${String(index)}]`));
  const ids = new Set(rigs.map((rig) => rig.id));
  const jobs = value['jobs'].map((job, index) => jobOf(job, `jobs[${String(index)}]`));
  for (const job of jobs)
    if (job.pin !== null && !ids.has(job.pin)) throw new Error(`replay fixture: ${job.id} names no rig ${job.pin}`);
  return {
    about: typeof value['about'] === 'string' ? value['about'] : '',
    start: typeof value['start'] === 'string' ? value['start'] : '',
    rigs,
    jobs: [...jobs].sort((a, b) => a.arrivalS - b.arrivalS || a.id.localeCompare(b.id)),
  };
}

export const loadFixture = (file: string): ReplayFixture => parseFixture(readFileSync(file, 'utf8'));

/** The priority a dispatcher tier maps to: lane checks are interactive, merge checks unattended, the wave gate background. */
export function priorityOf(job: ReplayJob): Priority {
  if (/^(?:rq:)?(?:rqfix|rig-c):/.test(job.label)) return 'unblocking';
  switch (job.tier) {
    case 'T0':
    case 'T1':
      return 'interactive';
    case 'T2':
      return 'unattended';
    default:
      return 'background';
  }
}

/** The machines whose declared features cover every need of `job`. */
export function fitRigs(fixture: ReplayFixture, job: ReplayJob): readonly ReplayRig[] {
  return fixture.rigs.filter((rig) => job.needs.every((need) => rig.features.includes(need)));
}

/**
 * The job as the scheduler sees it. A pin is STATED (it never moves) when the job's needs are met by its machine alone;
 * otherwise it is a preference, which the rules version decides about.
 */
export function placementJob(fixture: ReplayFixture, job: ReplayJob, withNeeds = true): PlacementJob {
  const fit = fitRigs(fixture, job);
  const pin = job.pin;
  const onlyThere = pin !== null && fit.length === 1 && fit[0]?.id === pin;
  return {
    id: job.id,
    label: job.label,
    request: { memoryBytes: job.memGiB * GiB, cores: 1 },
    priority: priorityOf(job),
    projectId: null,
    sessionId: null,
    machineId: job.pin,
    pinReason: onlyThere ? `only ${pin} has ${job.needs.join(', ')}` : null,
    gpu: false,
    ...(withNeeds && job.needs.length > 0 ? { needs: { features: job.needs } } : {}),
  };
}
