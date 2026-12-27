/**
 * The verify scripts' shared setup for the memory engine: the two stores (in-memory, SQLite through node:sqlite), a
 * harness that builds an engine over each, and a tiny check runner. Used by memory-access.ts and memory-retrieval.ts.
 */
import { DatabaseSync } from 'node:sqlite';
import {
  exclusionList,
  InMemoryStore,
  scopeVisibility,
  SqliteMemoryStore,
  type EmbedderPort,
  type EngineDeps,
  type ExtractorModel,
  type MemoryCaller,
  type MemoryHost,
  type MemoryJob,
  type MemoryStoragePort,
  type MemoryAdminPort,
  type ProfileStorePort,
} from '@cuckcode/memory';

export type FullStore = MemoryStoragePort & MemoryAdminPort & ProfileStorePort;

export interface Env {
  readonly name: string;
  readonly store: FullStore;
  readonly jobs: MemoryJob[];
  /** Builds an engine over `store` (or a substituted store: the mutants). */
  engine(options?: {
    store?: FullStore;
    model?: ExtractorModel | null;
    embedder?: EmbedderPort | null;
    threshold?: number;
  }): EngineDeps;
  dispose(): Promise<void>;
}

export function caller(
  personId: string,
  host: { organizationId?: string; projectIds?: string[]; admin?: boolean } = {},
): MemoryCaller {
  return { personId, impersonating: false, host: { organizationId: 'org-1', projectIds: [], admin: false, ...host } };
}

function makeEngine(
  env: { store: FullStore; jobs: MemoryJob[] },
  now: () => string,
  options: Parameters<Env['engine']>[0] = {},
): EngineDeps {
  const store = options.store ?? env.store;
  const host: MemoryHost = {
    storage: store,
    visibility: scopeVisibility,
    exclusions: exclusionList({}),
    embedder: options.embedder ?? null,
    jobs: {
      enqueue: (job) => {
        env.jobs.push(job);
        return Promise.resolve();
      },
    },
    now,
  };
  let run = 0;
  return {
    host,
    reviewThreshold: options.threshold ?? 0.6,
    model: options.model ?? null,
    profiles: store,
    admin: store,
    system: { personId: null, impersonating: false, host: { organizationId: 'org-1', projectIds: [], admin: true } },
    runId: () => `run-${String((run += 1))}`,
  };
}

export interface StoreFactory {
  readonly name: string;
  make(): Promise<Env>;
}

const fixedNow = () => '2026-11-01T00:00:00.000Z';

export function storeFactories(): Promise<StoreFactory[]> {
  const factories: StoreFactory[] = [
    {
      name: 'in-memory',
      make() {
        const store = new InMemoryStore(fixedNow);
        const jobs: MemoryJob[] = [];
        return Promise.resolve({
          name: 'in-memory',
          store,
          jobs,
          engine: (o) => makeEngine({ store, jobs }, fixedNow, o),
          dispose: () => Promise.resolve(),
        });
      },
    },
    {
      name: 'sqlite',
      make() {
        const db = new DatabaseSync(':memory:');
        const store = new SqliteMemoryStore(db, fixedNow);
        const jobs: MemoryJob[] = [];
        return Promise.resolve({
          name: 'sqlite',
          store,
          jobs,
          engine: (o) => makeEngine({ store, jobs }, fixedNow, o),
          dispose: () => {
            db.close();
            return Promise.resolve();
          },
        });
      },
    },
  ];
  return Promise.resolve(factories);
}

export interface CheckResult {
  readonly name: string;
  readonly error: string | null;
}

export type Check = (env: Env) => Promise<void>;

export function expect(condition: boolean, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

export async function runChecks(env: Env, checks: Readonly<Record<string, Check>>): Promise<CheckResult[]> {
  const out: CheckResult[] = [];
  for (const [name, check] of Object.entries(checks)) {
    try {
      await check(env);
      out.push({ name, error: null });
    } catch (error) {
      out.push({ name, error: error instanceof Error ? error.message : String(error) });
    }
  }
  return out;
}
