/**
 * Learned requests (DESIGN.md § Resource reservations › Every job asks for what it needs; ledger A3.10): a job's
 * default request is the peak the same command used LAST time in the same project, plus a margin. Not a guess, and
 * not an average: the last run is the best predictor of the next, and a run killed at its cap is recorded at what it
 * reached, so the next one asks for more.
 *
 * Pure here; ./learned-repo.ts keeps the peaks (fleet_learned_requests) and the service records them when a job ends.
 */
import type { ResourceRequest } from './admission.ts';

const MIB = 1024 ** 2;

export interface LearnPolicy {
  /** Added on top of the peak: 0.25 = 25%. */
  readonly margin: number;
  /** Memory requests round up to this. */
  readonly memoryStepBytes: number;
  /** Never below this, however small the last run was. */
  readonly floor: ResourceRequest;
}

export const DEFAULT_LEARN_POLICY: LearnPolicy = {
  margin: 0.25,
  memoryStepBytes: 64 * MIB,
  floor: { memoryBytes: 256 * MIB, cores: 0.5 },
};

/** What a project's command used at its most, the last time it ran. */
export interface Peak {
  readonly memoryBytes: number;
  readonly cores: number;
}

/** Who the peak belongs to: one project's one command (see `commandKey`). */
export interface LearnKey {
  readonly projectId: string;
  readonly command: string;
}

/**
 * The stable form of a command line: whitespace collapsed, at most 400 characters. Two spellings of one command
 * share a peak; an argument that changes per run (a timestamp) makes its own, which is the honest answer.
 */
export function commandKey(command: string): string {
  return command.trim().replace(/\s+/g, ' ').slice(0, 400);
}

const roundUp = (value: number, step: number): number => Math.ceil(value / step) * step;

/** The request learned from `peak`: the peak plus the margin, rounded up, never below the floor. */
export function learnedRequest(peak: Peak, policy: LearnPolicy = DEFAULT_LEARN_POLICY): ResourceRequest {
  const memory = roundUp(peak.memoryBytes * (1 + policy.margin), policy.memoryStepBytes);
  const cores = roundUp(peak.cores * (1 + policy.margin), 0.5);
  return {
    memoryBytes: Math.max(policy.floor.memoryBytes, memory),
    cores: Math.max(policy.floor.cores, cores),
  };
}

export type RequestSource = 'override' | 'learned' | 'default';

export interface ChosenRequest {
  readonly request: ResourceRequest;
  readonly source: RequestSource;
}

/**
 * The request a job runs with: a person's or an agent's override wins; else the learned one; else the caller's
 * default (a sandbox profile's size). Each field of an override may be given alone.
 */
export function chooseRequest(input: {
  readonly override: Partial<ResourceRequest> | null;
  readonly peak: Peak | null;
  readonly fallback: ResourceRequest;
  readonly policy?: LearnPolicy;
}): ChosenRequest {
  const base: ChosenRequest =
    input.peak === null
      ? { request: input.fallback, source: 'default' }
      : { request: learnedRequest(input.peak, input.policy), source: 'learned' };
  const override = input.override;
  if (override === null || (override.memoryBytes === undefined && override.cores === undefined)) return base;
  return {
    request: {
      memoryBytes: override.memoryBytes ?? base.request.memoryBytes,
      cores: override.cores ?? base.request.cores,
    },
    source: 'override',
  };
}

/** Tracks each running job's highest measurement, so the end can record the peak. */
export class PeakTracker {
  readonly #peaks = new Map<string, Peak>();

  observe(jobId: string, sample: Partial<Peak>): void {
    const previous = this.#peaks.get(jobId) ?? { memoryBytes: 0, cores: 0 };
    this.#peaks.set(jobId, {
      memoryBytes: Math.max(previous.memoryBytes, sample.memoryBytes ?? 0),
      cores: Math.max(previous.cores, sample.cores ?? 0),
    });
  }

  /** The job's peak, forgotten as it is read (the job ended). Null when nothing was ever measured. */
  take(jobId: string): Peak | null {
    const peak = this.#peaks.get(jobId) ?? null;
    this.#peaks.delete(jobId);
    return peak === null || peak.memoryBytes === 0 ? null : peak;
  }
}
