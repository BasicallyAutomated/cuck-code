/**
 * Wires the memory engine (packages/memory) to this server: a store over the request's handle, the scope visibility
 * port, the embedder the deployment configured, and a jobs port that writes to the core queue. One `EngineDeps` per
 * request or job.
 */
import { randomUUID } from 'node:crypto';
import type { Kysely } from 'kysely';
import {
  chooseEmbedder,
  exclusionList,
  scopeVisibility,
  type EmbedderPort,
  type EngineDeps,
  type ExtractorModel,
  type MemoryCaller,
  type MemoryJob,
} from '@cuckcode/memory';
import { enqueue } from '../../core/jobs/queue.ts';
import type { Principal } from '../../core/auth/principal.ts';
import type { CoreTables } from '../../core/db/database.ts';
import type { AppServices } from '../../core/module.ts';
import type { BillingDeps } from '../accounts/billing.ts';
import { LocalMemoryStore } from './local-store.ts';

/** Who reads and edits every note (Settings › AI memory): in local mode the one person holds it. */
export const ADMIN_PERMISSION = 'members.manage';

export interface MemoryServerOptions {
  /** The projects a principal belongs to (anchor kind `project`). No projects module yet: none by default. */
  readonly projectIdsFor?: (
    principal: Principal,
    services: AppServices,
    within?: Kysely<CoreTables>,
  ) => Promise<readonly string[]>;
  /**
   * The embedder; default: the one knowledge uses (../knowledge-bases/ai.ts: the Embedder job's picked model in Lab ›
   * Models, else MEMORY_EMBEDDINGS_* or a vendor key from the environment), governed and ledgered; else none.
   */
  readonly embedder?: EmbedderPort | null;
  /**
   * The small model that extracts and consolidates. Default: for a `memory.extract` pass, the server's billed and
   * trailed extractor as the source's person (./learning/extractor.ts); for the jobs with no person (consolidate,
   * profile), none (their deterministic fallbacks). Null: no model anywhere (passes wait, as `no-model`).
   */
  readonly model?: ExtractorModel | null;
  /** The extractor's vendor adapter (a test's stand-in vendor); default: the real one per account. */
  readonly providerFor?: BillingDeps['providerFor'];
  /** How long a session or chat stays quiet before it is learned from; default MEMORY_LEARN_QUIET_MS, else 10 min. */
  readonly quietMs?: number;
}

/** The vector size the store keeps (MEMORY_EMBEDDINGS_DIMENSIONS to change it; the API is asked for this size). */
export const EMBEDDING_DIMENSIONS = 768;

/** What `embedderFromEnv` picked, said where a person can see it (Settings › AI memory's status, the boot log). */
export interface EmbedderChoice {
  readonly source: 'MEMORY_EMBEDDINGS_URL' | 'OPENAI_API_KEY' | 'FIREWORKS_API_KEY' | 'none';
  readonly baseUrl: string | null;
  readonly model: string | null;
}

/**
 * Which embedder the environment gives, in order: MEMORY_EMBEDDINGS_URL + MEMORY_EMBEDDINGS_KEY (any
 * OpenAI-compatible embeddings API); else the OpenAI key (text-embedding-3-small); else the Fireworks key
 * (Qwen3 Embedding 8B); else none, and search is by words only. A key that chats can also embed, so a local or serve
 * install with any of those keys gets vector recall with nothing more to set. Only against the vendor's own API: a
 * key pointed at another base (a proxy, a compatible server, a test's stand-in) is not assumed to embed.
 */
export function embedderChoice(env: NodeJS.ProcessEnv = process.env): EmbedderChoice & { readonly apiKey: string } {
  const set = (name: string) => (env[name] ?? '') !== '';
  if (set('MEMORY_EMBEDDINGS_URL') && set('MEMORY_EMBEDDINGS_KEY')) {
    return {
      source: 'MEMORY_EMBEDDINGS_URL',
      baseUrl: env['MEMORY_EMBEDDINGS_URL'] ?? '',
      apiKey: env['MEMORY_EMBEDDINGS_KEY'] ?? '',
      model: env['MEMORY_EMBEDDINGS_MODEL'] ?? 'text-embedding-3-small',
    };
  }
  // A test process never infers one from a key in the developer's shell (only MEMORY_EMBEDDINGS_* names one there).
  if (env['NODE_ENV'] === 'test' && env['MEMORY_EMBEDDINGS_INFER'] !== '1') {
    return { source: 'none', baseUrl: null, apiKey: '', model: null };
  }
  const official = (name: string, base: string) => !set(name) || (env[name] ?? '').replace(/\/+$/, '') === base;
  if (set('OPENAI_API_KEY') && official('OPENAI_BASE_URL', 'https://api.openai.com/v1')) {
    return {
      source: 'OPENAI_API_KEY',
      baseUrl: env['OPENAI_BASE_URL'] ?? 'https://api.openai.com/v1',
      apiKey: env['OPENAI_API_KEY'] ?? '',
      model: env['MEMORY_EMBEDDINGS_MODEL'] ?? 'text-embedding-3-small',
    };
  }
  if (set('FIREWORKS_API_KEY') && official('FIREWORKS_BASE_URL', 'https://api.fireworks.ai/inference/v1')) {
    return {
      source: 'FIREWORKS_API_KEY',
      baseUrl: env['FIREWORKS_BASE_URL'] ?? 'https://api.fireworks.ai/inference/v1',
      apiKey: env['FIREWORKS_API_KEY'] ?? '',
      model: env['MEMORY_EMBEDDINGS_MODEL'] ?? 'accounts/fireworks/models/qwen3-embedding-8b',
    };
  }
  return { source: 'none', baseUrl: null, apiKey: '', model: null };
}

/** The vendors' own embedding APIs: they take big batches and answer fast. */
const CLOUD_EMBEDDING_HOSTS = new Set(['api.openai.com', 'api.fireworks.ai', 'api.voyageai.com', 'api.cohere.com']);

/** Texts per request and the per-request deadline against a vendor's own API (measured: 64 chunks well under 15 s). */
export const CLOUD_EMBED_LIMITS = { batchSize: 64, timeoutMs: 15_000 } as const;
/**
 * The same against any other server (a local llama.cpp, an OpenAI-compatible gateway): buildbox's RTX 2080 took
 * 11–12.4 s for 64 chunks of the 8B, so 16 a request with a minute's deadline leaves room for a slow batch.
 */
export const SELF_HOSTED_EMBED_LIMITS = { batchSize: 16, timeoutMs: 60_000 } as const;

export interface EmbedLimits {
  /** Texts per embedding request in an index run. */
  readonly batchSize: number;
  /** How long one embedding request may take before it is abandoned (an index run; a search has its own deadline). */
  readonly timeoutMs: number;
}

const whole = (value: string | undefined, min: number, max: number): number | null => {
  if (value === undefined || value.trim() === '') return null;
  const n = Number(value);
  return Number.isInteger(n) && n >= min && n <= max ? n : null;
};

/**
 * The batch size and timeout for an embedder at `baseUrl`: MEMORY_EMBEDDINGS_BATCH (1–256) and
 * MEMORY_EMBEDDINGS_TIMEOUT_MS (1000–600000) when set, else the defaults for where it is (a vendor's API, or a
 * local or OpenAI-compatible server). An unusable value is ignored, never a zero batch.
 */
export function embedLimits(baseUrl: string | null, env: NodeJS.ProcessEnv = process.env): EmbedLimits {
  let host: string;
  try {
    host = baseUrl === null ? '' : new URL(baseUrl).hostname.toLowerCase();
  } catch {
    host = '';
  }
  const defaults = CLOUD_EMBEDDING_HOSTS.has(host) ? CLOUD_EMBED_LIMITS : SELF_HOSTED_EMBED_LIMITS;
  return {
    batchSize: whole(env['MEMORY_EMBEDDINGS_BATCH'], 1, 256) ?? defaults.batchSize,
    timeoutMs: whole(env['MEMORY_EMBEDDINGS_TIMEOUT_MS'], 1_000, 600_000) ?? defaults.timeoutMs,
  };
}

export function embedderFromEnv(env: NodeJS.ProcessEnv = process.env): EmbedderPort | null {
  const choice = embedderChoice(env);
  if (choice.source === 'none' || choice.baseUrl === null || choice.model === null) return null;
  const dimensions = Number(env['MEMORY_EMBEDDINGS_DIMENSIONS'] ?? EMBEDDING_DIMENSIONS) || EMBEDDING_DIMENSIONS;
  const { timeoutMs } = embedLimits(choice.baseUrl, env);
  return chooseEmbedder({
    api: { baseUrl: choice.baseUrl, apiKey: choice.apiKey, model: choice.model, dimensions, timeoutMs },
  });
}

/**
 * The engine's caller for a principal. `limited`: reach only `projectIds`, even for someone who manages the
 * organisation (an MCP connection limited to named projects, A4e.7: in local mode the one person holds every
 * permission, so without it they would read every project's notes through any connection).
 */
export function callerOf(
  principal: Principal,
  projectIds: readonly string[],
  options: {
    readonly limited?: boolean;
    /** The machines the person reaches (./machine-reach.ts): their notes are the person's to read and write. */
    readonly machineIds?: readonly string[];
  } = {},
): MemoryCaller {
  return {
    personId: principal.userId,
    impersonating: false,
    host: {
      organizationId: principal.org?.id ?? null,
      projectIds,
      machineIds: options.machineIds ?? [],
      admin: options.limited !== true && (principal.org?.permissions.has(ADMIN_PERMISSION) ?? false),
    },
  };
}

/** The job port: memory jobs ride the core queue, tagged with their organization. */
function jobsPort(db: Kysely<CoreTables>, orgId: string, traceparent: string | null) {
  return {
    async enqueue(
      job: MemoryJob,
      options?: { readonly runAfter?: string; readonly dedupeKey?: string },
    ): Promise<void> {
      await enqueue(
        db,
        `memory.${job.kind}`,
        { orgId, job },
        {
          ...(options?.dedupeKey === undefined ? {} : { dedupeKey: `${orgId}:${options.dedupeKey}` }),
          ...(options?.runAfter === undefined ? {} : { runAt: new Date(options.runAfter) }),
          traceParent: traceparent,
        },
      );
    },
  };
}

/**
 * The engine over a known embedder (null: full-text only). Callers use `engineFor` (./engine-for.ts), which resolves
 * the embedder from the one setting knowledge uses (the Embedder job in Lab › Models, else the environment's).
 */
export function engineWith(
  db: Kysely<CoreTables>,
  orgId: string,
  services: AppServices,
  options: MemoryServerOptions,
  embedder: EmbedderPort | null,
  traceparent: string | null = null,
): EngineDeps {
  // The app's SQLite file holds the vectors as BLOBs, ranked in process (./local-store.ts).
  const store = new LocalMemoryStore(db, orgId, services.now, embedder?.model ?? null);
  return {
    host: {
      storage: store,
      visibility: scopeVisibility,
      // The app's own exclusions: nothing but the caller's impersonation flag, which the engine checks itself.
      exclusions: exclusionList({}),
      embedder,
      jobs: jobsPort(db, orgId, traceparent),
      now: () => services.now().toISOString(),
    },
    reviewThreshold: 0.6,
    model: options.model ?? null,
    profiles: store,
    admin: store,
    system: {
      personId: null,
      impersonating: false,
      host: { organizationId: orgId, projectIds: [], machineIds: [], admin: true },
    },
    runId: () => `run-${randomUUID()}`,
  };
}
