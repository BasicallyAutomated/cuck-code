/**
 * The project index's jobs (docs/architecture/knowledge-index.md › Jobs), on the engine's queue:
 *
 *   knowledge-bases.reindex-all   at every start: every code project gets its base and a changed-files run; legacy
 *                                 content is moved once; vectors no chunk names any more are swept
 *   knowledge-bases.index         one run of a base (./run.ts); queues the next run until the pass is done, then the
 *                                 embed and tag-systems jobs
 *   knowledge-bases.embed         one embedding run (./embed.ts); queues the next while vectors are missing
 *   knowledge-bases.count         writes a base's status counters once, in slices (./status.ts: queued by a status
 *                                 that finds them never written)
 *
 * Off (`CAPABILITIES.knowledge.codeIndex` false): nothing is queued and a handler does nothing.
 *
 * One base is indexed by one run at a time in this process (a second run of the same base waits and comes back),
 * since a run and its continuation must never write the same base at once. The background work is LOW priority and
 * bounded: at most INDEX_RUNS_AT_ONCE index runs and EMBED_BASES_AT_ONCE bases' embedding runs at once in this
 * process, whatever the number of projects (an upgrade re-indexes every project; the queue's other jobs keep their
 * slots), and a job that has to wait comes back later: WAIT_MS after its first wait, doubled for each wait in a row,
 * at most WAIT_MAX_MS (a fixed 10 s made every waiting base a job every 10 s: 1,460 of them in 13 minutes after a
 * start of 59 bases). A start spreads its runs START_STAGGER_MS apart, and a fresh request for a base that already
 * waits under a wait key is that request (`queueIndex`). A run that changed no row refreshes no counter (a refresh
 * reads the whole base, in slices: ./status.ts). A continuation and a wait never reuse the key of the
 * job that queues them (the dedupe index holds a running job's key: the same key would be dropped), and a pass's
 * continuation waits under a key of its own pass, so it never merges with a fresh request for the same base (which
 * would start the pass again). An embedding run that failed comes back later each time (EMBED_RETRY_MS doubling,
 * at most EMBED_RETRY_MAX_MS); one stopped by the day's spend cap comes back after midnight UTC.
 */
import { stat } from 'node:fs/promises';
import { sql, type Kysely } from 'kysely';
import { CAPABILITIES } from '../../../../config/capabilities.ts';
import { enqueue } from '../../../core/jobs/queue.ts';
import type { CoreTables } from '../../../core/db/database.ts';
import type { AppServices } from '../../../core/module.ts';
import { folderOfProject } from '../../project-folders/folder.ts';
import { embedderFromEnv } from '../../memory/engine.ts';
import { knowledgeAI } from '../ai.ts';
import { knowledgeDb } from '../repo.ts';
import { enqueueTagSystems, systemKeysFor } from '../systems-hook.ts';
import { allProjects, ensureProjectBase } from './base.ts';
import { migrateLegacy, retireTransferredDocuments } from './documents.ts';
import { embedRun, sweepEmbeddings } from './embed.ts';
import type { Enumeration } from './enumerate.ts';
import { forgetHead } from './freshness.ts';
import { folderSource, indexRun, type IndexSource } from './run.ts';
import { COUNT_JOB, refreshCounters, type CountPayload } from './status.ts';

export const REINDEX_ALL_JOB = 'knowledge-bases.reindex-all';
export const INDEX_JOB = 'knowledge-bases.index';
export const EMBED_JOB = 'knowledge-bases.embed';

export interface IndexPayload {
  readonly baseId: string;
  readonly mode: 'changed' | 'full';
  /** Set on the continuations of a full pass. */
  readonly passStartedAt?: string;
  /** How many times this request waited for a free slot (its wait key alternates on it). */
  readonly waited?: number;
}

export interface EmbedPayload {
  readonly baseId: string;
  /** The run's number in this embedding pass (its continuation's key names the next one). */
  readonly run?: number;
  readonly waited?: number;
  /** Runs in a row that failed (the next waits EMBED_RETRY_MS × 2^failures, at most EMBED_RETRY_MAX_MS). */
  readonly failures?: number;
}

/** Index runs at once in this process: each writes the one SQLite connection, in short transactions. */
export const INDEX_RUNS_AT_ONCE = 1;
/** Bases embedding at once in this process (each keeps EMBED_IN_FLIGHT requests open). */
export const EMBED_BASES_AT_ONCE = 2;
/** A run that found no free slot (or its base busy) comes back this much later, doubled for each wait in a row … */
export const WAIT_MS = 10_000;
/** … up to this. */
export const WAIT_MAX_MS = 2 * 60_000;
/** At a start, the bases' changed-files runs are queued this far apart (59 bases: about a quarter of an hour). */
export const START_STAGGER_MS = 15_000;
/** After a failed embedding run, the next waits this long, doubled for each failure in a row … */
export const EMBED_RETRY_MS = 60_000;
/** … up to this. */
export const EMBED_RETRY_MAX_MS = 60 * 60_000;

/** Test seam: an embedding run's time budget (default EMBED_RUN_MS), so a proof can make a pass take several runs. */
export const embedJobSeam: { runMs?: number } = {};

/** Bases being indexed by this process right now. */
const running = new Set<string>();
/** Bases being embedded by this process right now. */
const embedding = new Set<string>();
/**
 * A pass's enumeration, reused by its continuations (the folder is read once per pass, even while other projects'
 * runs come between them). Reusing an older listing is safe: the pass records that listing's head, so freshness
 * (./freshness.ts) queues a changed run for anything that moved since.
 */
const enumerations = new Map<
  string,
  { readonly at: number; readonly pass: string; readonly enumeration: Enumeration }
>();
const ENUMERATION_REUSE_MS = 30 * 60_000;

/**
 * Queues a run of `baseId` (a no-op while one is already pending or running for it, or while a request of the same
 * mode waits for a slot: that one runs it). `runAt`: not before then (a start's stagger).
 */
export async function queueIndex(
  services: AppServices,
  baseId: string,
  mode: 'changed' | 'full',
  runAt?: Date,
): Promise<void> {
  if (!CAPABILITIES.knowledge.codeIndex) return;
  await knowledgeDb(services.db)
    .updateTable('knowledge_index_state')
    .set({ status: 'queued', updated_at: services.now() })
    .where('knowledge_base_id', '=', baseId)
    .where('status', '!=', 'indexing')
    .execute();
  const fresh = indexKeyOf({ baseId, mode });
  // the dedupe index's own predicate, spelled out, so this is a lookup in it (never a scan of the jobs table)
  const { rows } = await sql<{ one: number }>`
    select 1 as one from jobs
    where type = ${INDEX_JOB} and dedupe_key is not null and status in ('pending', 'running')
      and dedupe_key in (${`${fresh}:wait:0`}, ${`${fresh}:wait:1`})
    limit 1`.execute(services.db);
  if (rows.length > 0) return;
  await enqueue(services.db, INDEX_JOB, { baseId, mode } satisfies IndexPayload, {
    dedupeKey: fresh,
    maxAttempts: 3,
    ...(runAt === undefined ? {} : { runAt }),
  });
}

/**
 * Queues an embedding pass of `baseId` (a no-op while one is already pending for it). `within`: the request's
 * transaction when called inside one (the bare handle would wait for it).
 */
export async function queueEmbed(
  services: AppServices,
  baseId: string,
  runAt?: Date,
  within?: Kysely<CoreTables>,
): Promise<void> {
  if (!CAPABILITIES.knowledge.codeIndex) return;
  await enqueue(within ?? services.db, EMBED_JOB, { baseId } satisfies EmbedPayload, {
    dedupeKey: `embed:${baseId}`,
    maxAttempts: 3,
    ...(runAt === undefined ? {} : { runAt }),
  });
}

/** The next run of an embedding pass: its own key (the running job holds `embed:<base>` or its run's). */
export async function queueEmbedContinuation(
  services: AppServices,
  payload: EmbedPayload,
  runAt?: Date,
): Promise<void> {
  const run = (payload.run ?? 0) + 1;
  const next: EmbedPayload = {
    baseId: payload.baseId,
    run,
    ...(payload.failures === undefined || payload.failures === 0 ? {} : { failures: payload.failures }),
  };
  await enqueue(services.db, EMBED_JOB, next, {
    dedupeKey: `embed:${payload.baseId}:run:${String(run)}`,
    maxAttempts: 3,
    ...(runAt === undefined ? {} : { runAt }),
  });
}

/** The dedupe key of an index request: its base and mode, and the pass it continues (a fresh request has none). */
export function indexKeyOf(payload: IndexPayload): string {
  return `index:${payload.baseId}:${payload.mode}${payload.passStartedAt === undefined ? '' : `:pass:${payload.passStartedAt}`}`;
}

/** How long the `waited`th wait in a row lasts: WAIT_MS, doubled each time, at most WAIT_MAX_MS. */
export function waitMsOf(waited: number): number {
  return Math.min(WAIT_MS * 2 ** Math.max(0, Math.min(waited, 16) - 1), WAIT_MAX_MS);
}

/** `payload` again later (`waitMsOf`), under the wait key it does not hold now (they alternate). */
export async function queueWait(
  services: AppServices,
  type: typeof INDEX_JOB | typeof EMBED_JOB,
  payload: IndexPayload | EmbedPayload,
): Promise<void> {
  const waited = (payload.waited ?? 0) + 1;
  const kind = type === INDEX_JOB ? indexKeyOf(payload as IndexPayload) : `embed:${payload.baseId}`;
  await enqueue(
    services.db,
    type,
    { ...payload, waited },
    { dedupeKey: `${kind}:wait:${String(waited % 2)}`, runAt: new Date(services.now().getTime() + waitMsOf(waited)) },
  );
}

/** The project folder of a base's project (null: no project, or its folder is gone). */
async function folderOfBase(services: AppServices, projectId: string | null): Promise<string | null> {
  if (projectId === null) return null;
  const dir = await folderOfProject(services, projectId);
  if (dir === null) return null;
  const info = await stat(dir).catch(() => null);
  return info?.isDirectory() === true ? dir : null;
}

export interface RunBaseOptions {
  /** Where files come from (default: the project folder). */
  readonly source?: IndexSource;
  readonly maxFiles?: number;
  readonly maxMs?: number;
}

/**
 * One run of the index job for `payload` (the handler, and what tests and the eval call directly): returns whether
 * the pass is finished (when not, the handler has queued the next run).
 */
export async function runIndexJob(
  services: AppServices,
  payload: IndexPayload,
  options: RunBaseOptions = {},
): Promise<{ readonly finished: boolean; readonly written: number; readonly maxWriteMs: number }> {
  const db = knowledgeDb(services.db);
  const state = await db
    .selectFrom('knowledge_index_state')
    .selectAll()
    .where('knowledge_base_id', '=', payload.baseId)
    .executeTakeFirst();
  if (state === undefined) return { finished: true, written: 0, maxWriteMs: 0 };
  const dir = options.source === undefined ? await folderOfBase(services, state.project_id) : null;
  const source = options.source ?? (dir === null ? null : folderSource(dir, services.config.PROJECT_FOLDER));
  if (source === null) {
    await db
      .updateTable('knowledge_index_state')
      .set({ status: 'failed', last_error: 'the project folder is not there', updated_at: services.now() })
      .where('knowledge_base_id', '=', payload.baseId)
      .execute();
    return { finished: true, written: 0, maxWriteMs: 0 };
  }
  const now = services.now();
  const passStartedAt =
    payload.passStartedAt === undefined ? (payload.mode === 'full' ? now : null) : new Date(payload.passStartedAt);
  await db
    .updateTable('knowledge_index_state')
    .set({
      status: 'indexing',
      started_at: state.status === 'indexing' ? state.started_at : now,
      last_error: null,
      updated_at: now,
    })
    .where('knowledge_base_id', '=', payload.baseId)
    .execute();
  const pass = payload.passStartedAt;
  const reuse = enumerations.get(payload.baseId);
  const result = await indexRun(services, {
    baseId: payload.baseId,
    orgId: state.org_id,
    mode: payload.mode,
    passStartedAt,
    source,
    dataFolder: services.config.PROJECT_FOLDER,
    ...(options.maxFiles === undefined ? {} : { maxFiles: options.maxFiles }),
    ...(options.maxMs === undefined ? {} : { maxMs: options.maxMs }),
    systemsOf: async (kdb, fileId) => (fileId === null ? [] : systemKeysFor(kdb, payload.baseId, fileId)),
    ...(pass !== undefined && reuse?.pass === pass && Date.now() - reuse.at < ENUMERATION_REUSE_MS
      ? { enumeration: reuse.enumeration }
      : {}),
  });
  const passKey = (passStartedAt ?? now).toISOString();
  enumerations.set(payload.baseId, {
    at: reuse?.pass === passKey ? reuse.at : Date.now(),
    pass: passKey,
    enumeration: result.enumeration,
  });
  const finished = result.remaining === 0;
  await db
    .updateTable('knowledge_index_state')
    .set((eb) => ({
      root_kind: source.kind,
      status: finished ? 'idle' : 'indexing',
      index_version: result.changed ? eb('index_version', '+', 1) : eb.ref('index_version'),
      files_pending: result.remaining,
      ...(finished
        ? {
            head_commit: result.enumeration.head,
            dirty_hash: result.enumeration.dirtyHash,
            finished_at: services.now(),
          }
        : {}),
      updated_at: services.now(),
    }))
    .where('knowledge_base_id', '=', payload.baseId)
    .execute();
  // Counting a large base's rows holds the one connection for seconds: only when rows changed, or at its first finish.
  if (result.changed || (finished && state.finished_at === null)) {
    await refreshCounters(db, payload.baseId, services.now());
  }
  // Tagging (the systems lane): asked after every step that changed rows. The request waits (a retry every 30 s)
  // until the pass is complete, then tags that index version once (systems-hook.ts › enqueueTagSystems), so a pass
  // whose last step changed nothing is still tagged and a pass that changed nothing costs nothing. The resident
  // vector index reloads by itself on the version change (search/resident.ts), so nothing is forgotten here.
  if (result.changed) await enqueueTagSystems(services.db, payload.baseId);
  if (finished) {
    enumerations.delete(payload.baseId);
    if (result.removed > 0 || result.written.length > 0) await sweepEmbeddings(services);
    if (state.project_id !== null) {
      forgetHead(payload.baseId);
      // A transferred project's capped per-file documents go the moment its own index holds every file (they made the
      // base read "2,000 documents"; the next start would have retired them too).
      const retired = await retireTransferredDocuments(services, state.project_id);
      if (retired > 0)
        services.log.info({ baseId: payload.baseId, retired }, 'knowledge index: transfer documents retired');
    }
    await queueEmbed(services, payload.baseId);
  } else if (options.source === undefined) {
    await enqueue(
      services.db,
      INDEX_JOB,
      { baseId: payload.baseId, mode: payload.mode, passStartedAt: passKey } satisfies IndexPayload,
      // the key names its pass and what is left (every run does at least one file, so it always moves): the running
      // job holds its own key, so the same key would be a no-op
      {
        dedupeKey: `${indexKeyOf({ baseId: payload.baseId, mode: payload.mode, passStartedAt: passKey })}:next:${String(result.remaining)}`,
        maxAttempts: 3,
      },
    );
  }
  return { finished, written: result.written.length, maxWriteMs: result.maxWriteMs };
}

/** One embedding run for `baseId`, the next queued when vectors remain. */
export async function runEmbedJob(
  services: AppServices,
  baseId: string,
  signal?: AbortSignal,
  payload: EmbedPayload = { baseId },
): Promise<void> {
  const state = await knowledgeDb(services.db)
    .selectFrom('knowledge_index_state')
    .select(['org_id', 'project_id'])
    .where('knowledge_base_id', '=', baseId)
    .executeTakeFirst();
  if (state === undefined) return;
  const ai = await knowledgeAI(services, { orgId: state.org_id, projectId: state.project_id, userId: null });
  const result = await embedRun(services, {
    baseId,
    embedder: ai.embedder,
    embedderNote: ai.embedderNote,
    usdPerMillionTokens: ai.embedUsdPerMillionTokens ?? null,
    ...(ai.embedBatchSize === undefined ? {} : { batchSize: ai.embedBatchSize }),
    ...(embedJobSeam.runMs === undefined ? {} : { maxMs: embedJobSeam.runMs }),
    ...(signal === undefined ? {} : { signal }),
  });
  const at = services.now().getTime();
  if (result.state === 'day-cap' && result.remaining > 0) {
    const tomorrow = new Date(at);
    tomorrow.setUTCHours(24, 1, 0, 0);
    await queueEmbedContinuation(services, { baseId, run: payload.run ?? 0 }, tomorrow);
  } else if (result.state === 'ran' && result.remaining > 0) {
    // a failed run waits before the next try, longer after each failure in a row; otherwise the next follows at once
    const failures = result.failed ? (payload.failures ?? 0) + 1 : 0;
    const delay = Math.min(EMBED_RETRY_MS * 2 ** Math.max(0, failures - 1), EMBED_RETRY_MAX_MS);
    await queueEmbedContinuation(
      services,
      { baseId, run: payload.run ?? 0, failures },
      failures > 0 ? new Date(at + delay) : undefined,
    );
  }
}

/** Every project gets its base and a changed-files run; legacy content moves once. */
export async function runReindexAll(services: AppServices): Promise<{ readonly projects: number }> {
  if (!CAPABILITIES.knowledge.codeIndex) return { projects: 0 };
  // The old vectors' provenance: before the project index, every upload was embedded by the environment's embedder
  // (`embedderFromEnv`), never an AI account's, so that is the only model they may be labelled with (when its
  // dimensions match; else `legacy:<dims>`, compared with nothing).
  const legacy = embedderFromEnv();
  const migrated = await migrateLegacy(
    services,
    legacy === null ? null : { id: legacy.model, dims: legacy.dimensions },
  );
  if (migrated.documents > 0 || migrated.retired > 0) {
    services.log.info(migrated, 'knowledge index: legacy content moved into the project index');
  }
  // Uploads-only bases: vectors for today's embedder where theirs are of another model (a no-op when none is missing).
  for (const row of await knowledgeDb(services.db)
    .selectFrom('knowledge_index_state')
    .select('knowledge_base_id')
    .where('root_kind', '=', 'uploads')
    .execute()) {
    await queueEmbed(services, row.knowledge_base_id);
  }
  const swept = await sweepEmbeddings(services);
  if (swept > 0) services.log.info({ swept }, 'knowledge index: vectors no chunk names any more were deleted');
  let projects = 0;
  const start = services.now().getTime();
  for (const project of await allProjects(services.db)) {
    if ((await folderOfBase(services, project.id)) === null) continue;
    const baseId = await ensureProjectBase(services, project);
    // spread out: a start never asks for every base's run at once
    const runAt = projects === 0 ? undefined : new Date(start + projects * START_STAGGER_MS);
    await queueIndex(services, baseId, 'changed', runAt);
    projects += 1;
  }
  return { projects };
}

export function knowledgeJobs(services: AppServices) {
  return {
    [REINDEX_ALL_JOB]: async () => {
      const { projects } = await runReindexAll(services);
      services.log.info({ projects }, 'knowledge index: every project queued');
    },
    [INDEX_JOB]: async (payload: unknown) => {
      if (!CAPABILITIES.knowledge.codeIndex) return;
      const body = payload as IndexPayload;
      if (running.has(body.baseId) || running.size >= INDEX_RUNS_AT_ONCE) {
        await queueWait(services, INDEX_JOB, body);
        return;
      }
      running.add(body.baseId);
      try {
        await runIndexJob(services, body);
      } catch (error) {
        await knowledgeDb(services.db)
          .updateTable('knowledge_index_state')
          .set({
            status: 'failed',
            last_error: error instanceof Error ? error.message.slice(0, 2000) : String(error),
            updated_at: services.now(),
          })
          .where('knowledge_base_id', '=', body.baseId)
          .execute();
        throw error;
      } finally {
        running.delete(body.baseId);
      }
    },
    [EMBED_JOB]: async (payload: unknown, context: { readonly signal: AbortSignal }) => {
      if (!CAPABILITIES.knowledge.codeIndex) return;
      const body = payload as EmbedPayload;
      if (embedding.has(body.baseId) || embedding.size >= EMBED_BASES_AT_ONCE) {
        await queueWait(services, EMBED_JOB, body);
        return;
      }
      embedding.add(body.baseId);
      try {
        await runEmbedJob(services, body.baseId, context.signal, body);
      } finally {
        embedding.delete(body.baseId);
      }
    },
    [COUNT_JOB]: async (payload: unknown) => {
      if (!CAPABILITIES.knowledge.codeIndex) return;
      await refreshCounters(knowledgeDb(services.db), (payload as CountPayload).baseId, services.now());
    },
  };
}
