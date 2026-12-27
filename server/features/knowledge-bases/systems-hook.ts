/**
 * Where the project index calls the systems lane (docs/architecture/knowledge-systems.md): after files are written,
 * their systems are tagged (the `knowledge-bases.tag-systems` job), and the FTS `systems` column of their chunks is
 * filled from the tags. The search scopes by `knowledge_item_systems` through `scopedFileIds`.
 *
 * Owned by the systems lane (A5.39); the signatures are the ones lane A's index jobs and search pipeline call.
 *
 * Scope semantics: a system's scope is its SUBTREE (`server` holds `launchsite`): `any` is the union of the named
 * systems' subtrees, `all` needs one system of each named subtree. An ignored system scopes nothing itself, but its
 * files stay in its ancestors' scopes.
 */
import { sql, type Kysely } from 'kysely';
import { CAPABILITIES } from '../../../config/capabilities.ts';
import { enqueue } from '../../core/jobs/queue.ts';
import type { AppServices } from '../../core/module.ts';
import type { KnowledgeDb } from './repo.ts';
import { resolveSystemNames, SCOPE_MIN_CONFIDENCE, withDescendants } from './systems/catalogue.ts';
import { runTagSystems } from './systems/jobs.ts';
import { fileKeys } from './systems/tokens.ts';

export const TAG_SYSTEMS_JOB = 'knowledge-bases.tag-systems';
/** A tag request that could not run yet (the index pass is running, or another base is being tagged) asks again. */
export const TAG_RETRY_MS = 30_000;

export interface TagSystemsPayload {
  readonly baseId: string;
  /** The files that changed (advisory: the whole base is recomputed); null: every FTS row too (a catalogue edit). */
  readonly fileIds: readonly string[] | null;
  /** A retry's turn (`a`/`b` alternate, so a retry can queue the next while it holds its own dedupe key). */
  readonly retry?: 'a' | 'b';
}

/**
 * The one way to ask for tagging (lane A's index job after each step and at the end of a pass, the systems routes
 * after a catalogue edit): nothing when the switches are off, at most one pending request per base and kind.
 */
export async function enqueueTagSystems<T>(
  db: Kysely<T>,
  baseId: string,
  options: { readonly full?: boolean; readonly retry?: 'a' | 'b'; readonly runAt?: Date } = {},
): Promise<void> {
  if (!CAPABILITIES.knowledge.codeIndex || !CAPABILITIES.knowledge.systems) return;
  const kind = options.full === true ? 'full' : 'inc';
  await enqueue(
    db,
    TAG_SYSTEMS_JOB,
    {
      baseId,
      fileIds: options.full === true ? null : [],
      ...(options.retry === undefined ? {} : { retry: options.retry }),
    } satisfies TagSystemsPayload,
    {
      dedupeKey: `tag:${baseId}:${kind}${options.retry === undefined ? '' : `:${options.retry}`}`,
      maxAttempts: 3,
      ...(options.runAt === undefined ? {} : { runAt: options.runAt }),
    },
  );
}

/**
 * The tag-systems job's handler: resolves the base's edges, tags its files and rewrites their chunks' FTS `systems`
 * column (./systems/jobs.ts › runTagSystems: one run per base and per process, never on a half-written index). A
 * request that cannot run yet queues its retry; the whole base is recomputed and only the rows that differ are
 * written.
 */
export async function tagSystemsJob(services: AppServices, payload: TagSystemsPayload): Promise<void> {
  if (!CAPABILITIES.knowledge.codeIndex || !CAPABILITIES.knowledge.systems) return;
  const full = payload.fileIds === null;
  const outcome = await runTagSystems(services, payload.baseId, { full });
  if (!outcome.ran && (outcome.reason === 'incomplete' || outcome.reason === 'busy'))
    await enqueueTagSystems(services.db, payload.baseId, {
      full,
      retry: payload.retry === 'a' ? 'b' : 'a',
      runAt: new Date(services.now().getTime() + TAG_RETRY_MS),
    });
}

/**
 * The system keys of a file (home and touches at the scope's confidence, ancestors included), for its chunk headers
 * and its FTS `systems` column when the file is (re)written. The index turns each key into its token (`sys_<key>`).
 */
export async function systemKeysFor(db: KnowledgeDb, baseId: string, fileId: string): Promise<readonly string[]> {
  return fileKeys(db, baseId, fileId);
}

/** What a system scope resolves to: the systems' keys found, and the words for what did not resolve. */
export interface ResolvedScope {
  /** The keys that resolved (aliases mapped to their system's key). */
  readonly keys: readonly string[];
  readonly systemIds: readonly string[];
  /** In words: an unknown name and its near match, or null. */
  readonly note: string | null;
}

/** Resolves system keys or aliases of a base; an unknown name is said in `note`, never silently dropped. */
export async function resolveSystems(
  db: KnowledgeDb,
  baseId: string,
  names: readonly string[],
): Promise<ResolvedScope> {
  return resolveSystemNames(db, baseId, names);
}

async function filesIn(
  db: KnowledgeDb,
  baseId: string,
  systemIds: readonly string[],
  minConfidence: number,
): Promise<Set<string>> {
  const out = new Set<string>();
  for (let i = 0; i < systemIds.length; i += 500) {
    const rows = await db
      .selectFrom('knowledge_item_systems')
      .select('item_id')
      .where('knowledge_base_id', '=', baseId)
      .where('system_id', 'in', systemIds.slice(i, i + 500))
      .where('confidence', '>=', minConfidence)
      .where('item_type', '=', 'file')
      .execute();
    for (const row of rows) out.add(row.item_id);
  }
  return out;
}

/**
 * The file ids in the scope: `any` of the systems or `all` of them (each with its subtree). Null: no scope (search
 * the whole base).
 *
 * The SAME files the word index's `sys_` tokens give (./systems/tokens.ts): FILE-level assignments only (a symbol's
 * cross-system references are lifted to its file by tagging, and a person's removal blocks that lift), at
 * SCOPE_MIN_CONFIDENCE or above (`minConfidence` can only raise it), subtrees walked through ignored systems.
 */
export async function scopedFileIds(
  db: KnowledgeDb,
  baseId: string,
  scope: { readonly systemIds: readonly string[]; readonly match: 'any' | 'all'; readonly minConfidence: number },
): Promise<readonly string[] | null> {
  if (scope.systemIds.length === 0) return null;
  const minConfidence = Math.max(SCOPE_MIN_CONFIDENCE, scope.minConfidence);
  if (scope.match === 'any')
    return [...(await filesIn(db, baseId, await withDescendants(db, baseId, scope.systemIds), minConfidence))];
  const sets: Set<string>[] = [];
  for (const systemId of scope.systemIds)
    sets.push(await filesIn(db, baseId, await withDescendants(db, baseId, [systemId]), minConfidence));
  const [first, ...rest] = sets;
  return first === undefined ? [] : [...first].filter((id) => rest.every((set) => set.has(id)));
}

/** The systems of each file (for hits), by file id: its home first, then what it touches, best first. */
export async function systemsOfFiles(
  db: KnowledgeDb,
  baseId: string,
  fileIds: readonly string[],
): Promise<ReadonlyMap<string, readonly { readonly key: string; readonly role: 'home' | 'touches' }[]>> {
  const out = new Map<string, { key: string; role: 'home' | 'touches'; confidence: number }[]>();
  for (let i = 0; i < fileIds.length; i += 500) {
    const rows = await db
      .selectFrom('knowledge_item_systems as a')
      .innerJoin('knowledge_systems as s', 's.id', 'a.system_id')
      .select(['a.item_id', 's.key', 'a.role', 'a.confidence'])
      .where('a.knowledge_base_id', '=', baseId)
      .where('a.item_type', '=', 'file')
      .where('a.item_id', 'in', fileIds.slice(i, i + 500))
      .where('a.confidence', '>=', SCOPE_MIN_CONFIDENCE)
      .where('s.status', '!=', 'ignored')
      .execute();
    for (const row of rows) {
      const list = out.get(row.item_id) ?? [];
      const known = list.find((entry) => entry.key === row.key);
      if (known === undefined) list.push({ key: row.key, role: row.role, confidence: row.confidence });
      else if (row.role === 'home') known.role = 'home';
      out.set(row.item_id, list);
    }
  }
  return new Map(
    [...out].map(([id, list]) => [
      id,
      list
        .sort((a, b) => (a.role === b.role ? b.confidence - a.confidence : a.role === 'home' ? -1 : 1))
        .map(({ key, role }) => ({ key, role })),
    ]),
  );
}

/**
 * The systems' counts (confirmed, suggested, indexed files with no home). The status reads them from the state's
 * counters (./index/status.ts › refreshCounters counts the files with no home the same way, in slices).
 */
export async function systemsSummary(
  db: KnowledgeDb,
  baseId: string,
): Promise<{ readonly confirmed: number; readonly suggested: number; readonly untaggedFiles: number }> {
  const statuses = await db
    .selectFrom('knowledge_systems')
    .select(['status'])
    .select((eb) => eb.fn.countAll<number | string>().as('n'))
    .where('knowledge_base_id', '=', baseId)
    .groupBy('status')
    .execute();
  const count = (status: string) => Number(statuses.find((row) => row.status === status)?.n ?? 0);
  const untagged = await db
    .selectFrom('knowledge_files as f')
    .select((eb) => eb.fn.countAll<number | string>().as('n'))
    .where('f.knowledge_base_id', '=', baseId)
    .where('f.state', '=', 'indexed')
    .where((eb) =>
      eb.not(
        eb.exists(
          eb
            .selectFrom('knowledge_item_systems as a')
            .select('a.item_id')
            // text against text: a bare `f.id` (uuid, numeric affinity) cannot use the assignments' key (one scan of
            // every file assignment per file: minutes on AutoHUB)
            .where('a.item_id', '=', sql<string>`cast(f.id as text)`)
            .where('a.item_type', '=', 'file')
            .where('a.role', '=', 'home')
            .where('a.confidence', '>', 0),
        ),
      ),
    )
    .executeTakeFirst();
  return { confirmed: count('confirmed'), suggested: count('suggested'), untaggedFiles: Number(untagged?.n ?? 0) };
}
