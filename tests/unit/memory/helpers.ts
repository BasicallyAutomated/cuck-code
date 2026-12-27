import {
  InMemoryStore,
  scopeVisibility,
  exclusionList,
  TestEmbedder,
  type EngineDeps,
  type ExtractorModel,
  type MemoryCaller,
  type MemoryHost,
  type MemoryJob,
} from '@cuckcode/memory';
import type { ExclusionPort } from '@cuckcode/memory';

export function caller(
  personId: string,
  host: { organizationId?: string; projectIds?: string[]; machineIds?: string[]; admin?: boolean } = {},
): MemoryCaller {
  return { personId, impersonating: false, host: { organizationId: 'org-1', projectIds: [], admin: false, ...host } };
}

export const SYSTEM: MemoryCaller = {
  personId: null,
  impersonating: false,
  host: { organizationId: 'org-1', projectIds: [], admin: true },
};

/** A clock the test moves. */
export function clock(start = '2026-11-01T00:00:00.000Z'): { now: () => string; advanceDays(n: number): void } {
  let t = Date.parse(start);
  return {
    now: () => new Date(t).toISOString(),
    advanceDays: (n) => {
      t += n * 86_400_000;
    },
  };
}

export interface Fixture {
  readonly store: InMemoryStore;
  readonly deps: EngineDeps;
  readonly jobs: MemoryJob[];
  readonly embedder: TestEmbedder | null;
  readonly clock: ReturnType<typeof clock>;
}

export function engine(
  options: {
    model?: ExtractorModel | null;
    embedder?: TestEmbedder | null;
    exclusions?: ExclusionPort;
    threshold?: number;
  } = {},
): Fixture {
  const c = clock();
  const store = new InMemoryStore(c.now);
  const jobs: MemoryJob[] = [];
  const embedder = options.embedder === undefined ? null : options.embedder;
  const host: MemoryHost = {
    storage: store,
    visibility: scopeVisibility,
    exclusions: options.exclusions ?? exclusionList({}),
    embedder,
    jobs: {
      enqueue: (job) => {
        jobs.push(job);
        return Promise.resolve();
      },
    },
    now: c.now,
  };
  let run = 0;
  const deps: EngineDeps = {
    host,
    reviewThreshold: options.threshold ?? 0.6,
    model: options.model === undefined ? null : options.model,
    profiles: store,
    admin: store,
    system: SYSTEM,
    runId: () => `run-${String((run += 1))}`,
  };
  return { store, deps, jobs, embedder, clock: c };
}

/** A model that answers from a script, in order, and records what it was asked. */
export function scripted(
  answers: readonly (string | Error)[],
): ExtractorModel & { readonly asked: { system: string; prompt: string }[] } {
  const asked: { system: string; prompt: string }[] = [];
  let i = 0;
  return {
    asked,
    complete(request) {
      asked.push(request);
      const answer = answers[Math.min(i, answers.length - 1)];
      i += 1;
      return answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer ?? '');
    },
  };
}
