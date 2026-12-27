/**
 * The tag-systems job (`knowledge-bases.tag-systems`, design § 7.4; called through ../systems-hook.ts). For one base:
 *
 *  1. resolve the raw edges the code analyzer wrote (../symbols/analyzer.ts: `spec:` imports, `ref:` references)
 *     into file → file imports, test → tested-file edges and symbol → symbol calls (../symbols/resolve.ts);
 *  2. detect the base's systems once its index pass is COMPLETE and it holds none but a person's (./detect.ts →
 *     ./catalogue.ts): detecting on a half-written index would find only the first step's modules and never run
 *     again, and a system a person deleted is never brought back by itself (detection runs again on request);
 *  3. compute every automatic assignment (./tag.ts) and write only what changed (a person's rows are never touched);
 *  4. rewrite the FTS `systems` column of the files whose systems changed (./fts.ts).
 *
 * It runs outside any request, on the bare handle, in short transactions (the one SQLite connection serializes
 * writers), and gives the event loop a turn between them and every few milliseconds of its long loops: the driver
 * is synchronous, so a run over AutoHUB (18,000 files, 600,000 edges) would otherwise hold every request and socket
 * for its whole length (100 s measured, 2026-11-24). It reads the project's folder for manifests and git history only, never writing to it. Everything is
 * recomputed from the base's rows, so running it twice changes nothing the second time.
 *
 * `runTagSystems` is the one way in (the job handler, ../systems-hook.ts): one run per base at a time (a request
 * arriving during a run makes the run go once more instead of overlapping it), one run in the whole process at a
 * time (a run over a big project holds about 2 GB), an incremental run waits until the index pass is complete, and
 * an index version already tagged is not tagged again. Its inserts are idempotent besides.
 */
import { execFile } from 'node:child_process';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { sql, type Kysely } from 'kysely';
import type { CoreTables } from '../../../core/db/database.ts';
import { runStepsYielding, yielder, yieldToEventLoop } from '../../../core/jobs/yield.ts';
import type { AppServices } from '../../../core/module.ts';
import { areaRowsOf } from '../../code/areas/repo.ts';
import { folderOfProject } from '../../project-folders/folder.ts';
import { refreshCounters } from '../index/status.ts';
import { knowledgeDb, type KnowledgeDb, type KnowledgeTables } from '../repo.ts';
import { parseRawImport, parseRawRef, RAW_IMPORT, RAW_REF } from '../symbols/analyzer.ts';
import { languageOf } from '../symbols/languages.ts';
import { buildCallIndex, buildResolverIndex, resolveCall, resolveImport, type Manifest } from '../symbols/resolve.ts';
import { recordDetected, refreshSystemCounts, systemRowsOf, type IndexBase } from './catalogue.ts';
import { detectSystems } from './detect.ts';
import { rewriteFtsSystems } from './fts.ts';
import { isDistinctiveName } from './claims.ts';
import { assignmentSteps } from './tag.ts';
import { tagSystemsOf, keysByFile } from './tokens.ts';

const run = promisify(execFile);

/** Manifests and docs read for detection and resolution are read only up to this size. */
const MAX_READ_BYTES = 256 * 1024;
/** Co-change reads at most this many commits, and ignores a commit touching more files (a sweep, not a change). */
export const CO_CHANGE_COMMITS_READ = 2_000;
export const CO_CHANGE_MAX_FILES = 30;
const WRITE_BATCH = 500;

type EdgeRow = KnowledgeTables['knowledge_edges'];
type ItemRow = KnowledgeTables['knowledge_item_systems'];

export interface TagReport {
  readonly detected: number;
  readonly edges: {
    readonly imports: number;
    readonly calls: number;
    readonly external: number;
    readonly unresolved: number;
  };
  readonly assignments: { readonly written: number; readonly removed: number };
  readonly ftsRows: number;
  /** Each phase's time: resolving edges, detecting, computing the assignments, writing them, rewriting FTS rows. */
  readonly ms?: {
    readonly resolve: number;
    readonly detect: number;
    readonly assign: number;
    readonly write: number;
    readonly fts: number;
  };
}

/** What the job reads outside the database (a test or the eval passes its own; the real job reads the folder). */
export interface TagSources {
  readonly readFile: (relPath: string) => Promise<string | null>;
  readonly commits: () => Promise<readonly (readonly string[])[]>;
}

/** The project folder's files and git history, read-only and bounded. */
export function folderSources(dir: string | null): TagSources {
  return {
    async readFile(relPath) {
      if (dir === null) return null;
      const file = path.join(dir, ...relPath.split('/'));
      if (!file.startsWith(path.resolve(dir))) return null;
      const info = await stat(file).catch(() => null);
      if (info === null || !info.isFile() || info.size > MAX_READ_BYTES) return null;
      return readFile(file, 'utf8').catch(() => null);
    },
    async commits() {
      if (dir === null) return [];
      try {
        const out = await run(
          'git',
          ['-C', dir, 'log', '--no-merges', '--name-only', '--format=%x00', '-n', String(CO_CHANGE_COMMITS_READ)],
          { maxBuffer: 64 * 1024 * 1024, timeout: 30_000 },
        );
        return out.stdout
          .split('\0')
          .map((block) => block.split('\n').filter((line) => line.trim() !== ''))
          .filter((files) => files.length > 0 && files.length <= CO_CHANGE_MAX_FILES);
      } catch {
        return [];
      }
    },
  };
}

async function inBatches<T>(
  db: KnowledgeDb,
  rows: readonly T[],
  write: (trx: KnowledgeDb, batch: readonly T[]) => Promise<void>,
) {
  for (let i = 0; i < rows.length; i += WRITE_BATCH) {
    if (i > 0) await yieldToEventLoop();
    const batch = rows.slice(i, i + WRITE_BATCH);
    await db.transaction().execute((trx) => write(trx, batch));
  }
}

/** Edge rows read per page (a base's edges are read a page at a time, with a turn of the event loop between). */
const EDGE_PAGE = 20_000;

/**
 * A base's edges, raw (`confidence = 0`, what the analyzer wrote) or resolved (`confidence > 0`, but `contains` and
 * `co-changes`, which this job does not write), a page at a time: one query for AutoHUB's 600,000 rows held the
 * event loop for seconds. Pages walk the table in rowid order (`+knowledge_base_id` keeps SQLite from sorting the
 * base's index entries again for every page), so all the pages together read the table once.
 */
async function edgesOf(db: KnowledgeDb, baseId: string, which: 'raw' | 'resolved'): Promise<EdgeRow[]> {
  const out: EdgeRow[] = [];
  const filter = which === 'raw' ? sql`confidence = 0` : sql`confidence > 0 and kind not in ('contains', 'co-changes')`;
  for (let after = 0; ;) {
    const page = await sql<EdgeRow & { readonly row: number }>`
      select rowid as row, knowledge_base_id, from_type, from_id, to_type, to_id, kind, confidence, resolution, count
        from knowledge_edges
       where rowid > ${after} and +knowledge_base_id = ${baseId} and ${filter}
       order by rowid limit ${EDGE_PAGE}`.execute(db);
    for (const { row: _row, ...edge } of page.rows) out.push(edge);
    const last = page.rows.at(-1);
    if (last === undefined || page.rows.length < EDGE_PAGE) return out;
    after = last.row;
    await yieldToEventLoop();
  }
}

const edgeKey = (edge: Pick<EdgeRow, 'from_type' | 'from_id' | 'to_type' | 'to_id' | 'kind'>) =>
  `${edge.from_type}|${edge.from_id}|${edge.to_type}|${edge.to_id}|${edge.kind}`;

/** Step 1: the base's raw edges resolved; the resolved set replaces the previous one. */
async function resolveEdges(
  db: KnowledgeDb,
  baseId: string,
  files: readonly {
    readonly id: string;
    readonly path: string;
    readonly language: string | null;
    readonly kind: string;
  }[],
  sources: TagSources,
): Promise<{
  report: TagReport['edges'];
  imports: { from: string; to: string; count: number }[];
  refs: {
    fromSymbol: string;
    fromFile: string;
    toSymbol: string;
    toFile: string;
    count: number;
    confidence: number;
  }[];
  specs: Map<string, string[]>;
}> {
  const maybe = yielder();
  const idOfPath = new Map(files.map((file) => [file.path, file.id]));
  const fileOf = new Map(files.map((file) => [file.id, file]));
  const manifests: Manifest[] = [];
  for (const file of files) {
    const name = file.path.slice(file.path.lastIndexOf('/') + 1);
    if (name === 'package.json' || name === 'go.mod' || /^tsconfig.*\.json$/.test(name)) {
      const text = await sources.readFile(file.path);
      if (text !== null) manifests.push({ path: file.path, text });
    }
  }
  const resolver = buildResolverIndex(
    files.map((file) => file.path),
    manifests,
  );
  const raw = await edgesOf(db, baseId, 'raw');
  const symbols = await db
    .selectFrom('knowledge_symbols')
    .select(['id', 'file_id', 'name', 'qualified_name'])
    .where('knowledge_base_id', '=', baseId)
    .execute();
  const fileOfSymbol = new Map(symbols.map((symbol) => [symbol.id, symbol.file_id]));
  const resolved = new Map<string, EdgeRow>();
  const put = (edge: EdgeRow) => {
    const key = edgeKey(edge);
    const known = resolved.get(key);
    resolved.set(key, known === undefined ? edge : { ...known, count: known.count + edge.count });
  };
  const importedFiles = new Map<string, Set<string>>();
  const specs = new Map<string, string[]>();
  let unresolved = 0;
  for (const edge of raw) {
    await maybe();
    if (edge.kind !== 'imports' || !edge.to_id.startsWith(RAW_IMPORT) || edge.from_type !== 'file') continue;
    const parsed = parseRawImport(edge.to_id);
    const from = fileOf.get(edge.from_id);
    if (parsed === null || from === undefined) continue;
    specs.set(from.id, [...(specs.get(from.id) ?? []), parsed.spec]);
    const language = languageOf(from.path);
    const target = resolveImport(resolver, from.path, language, parsed.spec, parsed.kind, parsed.system);
    if (target === null) {
      unresolved += 1;
      continue;
    }
    if (target.kind === 'external') {
      put({
        knowledge_base_id: baseId,
        from_type: 'file',
        from_id: from.id,
        to_type: 'external',
        to_id: target.id,
        kind: 'imports',
        confidence: 1,
        resolution: 'import-map',
        count: 1,
      });
      continue;
    }
    const to = idOfPath.get(target.path);
    if (to === undefined || to === from.id) continue;
    const confidence = target.resolution === 'suffix' ? 0.6 : 1;
    put({
      knowledge_base_id: baseId,
      from_type: 'file',
      from_id: from.id,
      to_type: 'file',
      to_id: to,
      kind: 'imports',
      confidence,
      resolution: target.resolution,
      count: 1,
    });
    if (from.kind === 'test')
      put({
        knowledge_base_id: baseId,
        from_type: 'file',
        from_id: from.id,
        to_type: 'file',
        to_id: to,
        kind: 'tests',
        confidence,
        resolution: target.resolution,
        count: 1,
      });
    let set = importedFiles.get(from.id);
    if (set === undefined) importedFiles.set(from.id, (set = new Set()));
    set.add(to);
  }
  // Through barrels: a file importing `index.ts` (or `__init__.py`, `mod.rs`) reaches what that barrel re-exports, so
  // a call into a re-exported function resolves by the import map, two hops at most.
  const BARREL = /(^|\/)(index\.[cm]?[jt]sx?|__init__\.py|mod\.rs|lib\.rs)$/;
  const pathOfId = new Map(files.map((file) => [file.id, file.path]));
  const reachableMemo = new Map<string, ReadonlySet<string>>();
  const reachable = (fileId: string): ReadonlySet<string> => {
    const known = reachableMemo.get(fileId);
    if (known !== undefined) return known;
    const out = new Set(importedFiles.get(fileId) ?? []);
    let frontier = [...out];
    for (let hop = 0; hop < 2; hop += 1) {
      const next: string[] = [];
      for (const id of frontier)
        if (BARREL.test(pathOfId.get(id) ?? ''))
          for (const target of importedFiles.get(id) ?? [])
            if (!out.has(target)) {
              out.add(target);
              next.push(target);
            }
      frontier = next;
    }
    reachableMemo.set(fileId, out);
    return out;
  };
  const callIndex = buildCallIndex(
    symbols.map((symbol) => ({
      id: symbol.id,
      fileId: symbol.file_id,
      filePath: fileOf.get(symbol.file_id)?.path ?? '',
      name: symbol.name,
      qualifiedName: symbol.qualified_name,
    })),
  );
  for (const edge of raw) {
    await maybe();
    if (!edge.to_id.startsWith(RAW_REF)) continue;
    const parsed = parseRawRef(edge.to_id);
    const fromFile = edge.from_type === 'file' ? edge.from_id : fileOfSymbol.get(edge.from_id);
    const file = fromFile === undefined ? undefined : fileOf.get(fromFile);
    if (parsed === null || file === undefined) continue;
    const target = resolveCall(callIndex, {
      fromFileId: file.id,
      fromFilePath: file.path,
      name: parsed.name,
      receiver: parsed.receiver,
      importedFiles: reachable(file.id),
      fromSymbolId: edge.from_type === 'symbol' ? edge.from_id : null,
    });
    if (target === null) {
      unresolved += 1;
      continue;
    }
    put({
      knowledge_base_id: baseId,
      from_type: edge.from_type,
      from_id: edge.from_id,
      to_type: 'symbol',
      to_id: target.symbol.id,
      kind: edge.kind,
      confidence: target.confidence,
      resolution: target.resolution,
      count: edge.count,
    });
  }
  // The resolved set replaces the previous one by DIFFERENCE (the raw rows and `contains` stay): a run with nothing
  // changed writes nothing, and one changed file rewrites only its own edges and those into its symbols.
  const rows = [...resolved.values()];
  const before = await edgesOf(db, baseId, 'resolved');
  const known = new Map(before.map((row) => [edgeKey(row), row]));
  const same = (a: EdgeRow, b: EdgeRow) =>
    a.confidence === b.confidence && a.resolution === b.resolution && a.count === b.count;
  const stale = before.filter((row) => {
    const next = resolved.get(edgeKey(row));
    return next === undefined || !same(next, row);
  });
  const fresh = rows.filter((row) => {
    const old = known.get(edgeKey(row));
    return old === undefined || !same(old, row);
  });
  await inBatches(db, stale, async (trx, batch) => {
    for (const row of batch)
      await trx
        .deleteFrom('knowledge_edges')
        .where('from_type', '=', row.from_type)
        .where('from_id', '=', row.from_id)
        .where('to_type', '=', row.to_type)
        .where('to_id', '=', row.to_id)
        .where('kind', '=', row.kind)
        .execute();
  });
  await inBatches(db, fresh, async (trx, batch) => {
    await trx
      .insertInto('knowledge_edges')
      .values([...batch])
      .onConflict((c) => c.doNothing())
      .execute();
  });
  const imports = rows
    .filter((row) => row.kind === 'imports' && row.to_type === 'file')
    .map((row) => ({ from: row.from_id, to: row.to_id, count: row.count }));
  const refs = rows
    .filter((row) => row.to_type === 'symbol' && row.from_type === 'symbol')
    .map((row) => ({
      fromSymbol: row.from_id,
      fromFile: fileOfSymbol.get(row.from_id) ?? '',
      toSymbol: row.to_id,
      toFile: fileOfSymbol.get(row.to_id) ?? '',
      count: row.count,
      confidence: row.confidence,
    }));
  return {
    report: {
      imports: imports.length,
      calls: rows.filter((row) => row.to_type === 'symbol').length,
      external: rows.filter((row) => row.to_type === 'external').length,
      unresolved,
    },
    imports,
    refs,
    specs,
  };
}

/** Step 2: the systems a base gets the first time it has none (and whenever a person asks: ./routes.ts). */
export async function detectInto(
  db: KnowledgeDb,
  coreDb: Kysely<CoreTables>,
  base: IndexBase,
  projectId: string | null,
  sources: TagSources,
  now: Date,
): Promise<number> {
  const paths = (
    await db.selectFrom('knowledge_files').select('path').where('knowledge_base_id', '=', base.id).execute()
  ).map((row) => row.path);
  const areas = projectId === null ? [] : await areaRowsOf(coreDb, projectId).catch(() => []);
  const candidates = await detectSystems({
    paths,
    readFile: sources.readFile,
    areas: areas
      .filter((area) => area.promoted_project_id === null)
      .map((area) => ({ id: area.id, path: area.path, name: area.name, kind: area.kind, status: area.status })),
  });
  return recordDetected(db, base, candidates, now);
}

/** The kinds of definition a doc names by name (a class, a function, a type …; never a method or a local). */
const CLAIMED_KINDS = ['class', 'interface', 'type', 'function', 'component', 'enum', 'struct', 'trait'] as const;

/**
 * Exported symbols a doc can name (./claims.ts › isDistinctiveName) and that exactly one file defines: the name →
 * that file. A name two files define says nothing about which.
 */
async function distinctiveDefinitions(db: KnowledgeDb, baseId: string): Promise<Map<string, string>> {
  const rows = await db
    .selectFrom('knowledge_symbols')
    .select((eb) => ['name', eb.fn.min('file_id').as('file_id')])
    .where('knowledge_base_id', '=', baseId)
    .where('exported', '=', 1)
    .where('kind', 'in', CLAIMED_KINDS)
    .groupBy('name')
    .having((eb) => eb.fn.count('file_id').distinct(), '=', 1)
    .execute();
  return new Map(rows.filter((row) => isDistinctiveName(row.name)).map((row) => [row.name, row.file_id]));
}

/** The job: one base tagged (see the file header). */
export async function tagBase(
  services: AppServices,
  baseId: string,
  given?: TagSources,
  options: {
    /** Rewrite every file's FTS row (after a catalogue edit: a rename, merge, ignore or delete changes tokens the
     * assignment rows alone cannot show). */
    readonly fullFts?: boolean;
  } = {},
): Promise<TagReport> {
  const db = knowledgeDb(services.db);
  const state = await db
    .selectFrom('knowledge_index_state')
    .select(['org_id', 'project_id', 'status', 'files_pending', 'finished_at'])
    .where('knowledge_base_id', '=', baseId)
    .executeTakeFirst();
  if (state === undefined)
    return {
      detected: 0,
      edges: { imports: 0, calls: 0, external: 0, unresolved: 0 },
      assignments: { written: 0, removed: 0 },
      ftsRows: 0,
    };
  const sources =
    given ?? folderSources(state.project_id === null ? null : await folderOfProject(services, state.project_id));
  const files = await db
    .selectFrom('knowledge_files')
    .select(['id', 'path', 'language', 'kind'])
    .where('knowledge_base_id', '=', baseId)
    .where('state', '!=', 'skipped')
    .execute();

  let last = performance.now();
  const lap = (): number => {
    const now = performance.now();
    const ms = Math.round(now - last);
    last = now;
    return ms;
  };
  const edges = await resolveEdges(db, baseId, files, sources);
  const resolveMs = lap();
  await yieldToEventLoop();
  const base = { id: baseId, orgId: state.org_id };
  const detected =
    indexComplete(state) && (await systemRowsOf(db, baseId)).every((row) => row.source === 'person')
      ? await detectInto(db, services.db, base, state.project_id, sources, services.now())
      : 0;

  const detectMs = lap();
  await yieldToEventLoop();
  const systems = await tagSystemsOf(db, baseId);
  const existing = await db
    .selectFrom('knowledge_item_systems')
    .selectAll()
    .where('knowledge_base_id', '=', baseId)
    .execute();
  const person = existing.filter((row) => row.source === 'person');
  const docFiles = files.filter((file) => file.kind === 'doc');
  const docText = new Map<string, string>();
  for (let i = 0; i < docFiles.length; i += 200) {
    await yieldToEventLoop();
    const batch = docFiles.slice(i, i + 200).map((file) => file.id);
    const chunks = await db
      .selectFrom('knowledge_index_chunks')
      .select(['file_id', 'display_text'])
      .where('file_id', 'in', batch)
      .orderBy('position')
      .execute();
    for (const chunk of chunks)
      if (chunk.file_id !== null)
        docText.set(chunk.file_id, `${docText.get(chunk.file_id) ?? ''}\n${chunk.display_text}`);
  }
  const definitions = await distinctiveDefinitions(db, baseId);
  const commits = await sources.commits();
  const assignments = await runStepsYielding(
    assignmentSteps({
      files: files.map((file) => ({ id: file.id, path: file.path, isDoc: file.kind === 'doc' })),
      systems,
      imports: edges.imports,
      importSpecs: edges.specs,
      references: edges.refs,
      docText,
      definitions,
      commits,
      person: person.map((row) => ({
        itemType: row.item_type === 'symbol' ? 'symbol' : 'file',
        itemId: row.item_id,
        systemId: row.system_id,
        role: row.role,
        source: row.source,
        confidence: row.confidence,
        evidence: row.evidence,
      })),
    }),
  );

  const assignMs = lap();
  await yieldToEventLoop();
  // Write only the difference (a person's rows are never touched).
  const rowKey = (row: Pick<ItemRow, 'item_type' | 'item_id' | 'system_id' | 'source'>) =>
    `${row.item_type}|${row.item_id}|${row.system_id}|${row.source}`;
  const automatic = new Map(existing.filter((row) => row.source !== 'person').map((row) => [rowKey(row), row]));
  const wanted = new Map(
    assignments.map((a) => {
      const row: ItemRow = {
        item_type: a.itemType,
        item_id: a.itemId,
        system_id: a.systemId,
        knowledge_base_id: baseId,
        role: a.role,
        source: a.source,
        confidence: a.confidence,
        evidence: a.evidence,
      };
      return [rowKey(row), row];
    }),
  );
  const stale = [...automatic.entries()].filter(([key, row]) => {
    const next = wanted.get(key);
    return next?.role !== row.role || next.confidence !== row.confidence || next.evidence !== row.evidence;
  });
  const fresh = [...wanted.entries()].filter(([key, row]) => {
    const known = automatic.get(key);
    return known?.role !== row.role || known.confidence !== row.confidence || known.evidence !== row.evidence;
  });
  await inBatches(db, stale, async (trx, batch) => {
    for (const [, row] of batch)
      await trx
        .deleteFrom('knowledge_item_systems')
        .where('item_type', '=', row.item_type)
        .where('item_id', '=', row.item_id)
        .where('system_id', '=', row.system_id)
        .where('source', '=', row.source)
        .execute();
  });
  await inBatches(db, fresh, async (trx, batch) => {
    await trx
      .insertInto('knowledge_item_systems')
      .values(batch.map(([, row]) => row))
      // Idempotent: a row another writer put there meanwhile is brought to this run's answer, never a failure.
      .onConflict((c) =>
        c.columns(['item_type', 'item_id', 'system_id', 'source']).doUpdateSet((eb) => ({
          role: eb.ref('excluded.role'),
          confidence: eb.ref('excluded.confidence'),
          evidence: eb.ref('excluded.evidence'),
        })),
      )
      .execute();
  });

  const writeMs = lap();
  await yieldToEventLoop();
  // FTS tokens of every file whose tokens moved.
  const all = [...wanted.values(), ...person];
  const before = keysByFile(
    existing.map((row) => ({
      itemType: row.item_type === 'symbol' ? 'symbol' : 'file',
      itemId: row.item_id,
      systemId: row.system_id,
      confidence: row.confidence,
    })),
    systems,
  );
  const after = keysByFile(
    all
      .filter((row) => !(row.source === 'person' && row.confidence === 0))
      .map((row) => ({
        itemType: row.item_type === 'symbol' ? 'symbol' : 'file',
        itemId: row.item_id,
        systemId: row.system_id,
        confidence: row.confidence,
      })),
    systems,
  );
  const changed = new Map<string, readonly string[]>();
  for (const file of files) {
    const next = after.get(file.id) ?? [];
    if ((before.get(file.id) ?? []).join(' ') !== next.join(' ') || detected > 0 || options.fullFts === true)
      changed.set(file.id, next);
  }
  const ftsRows = await rewriteFtsSystems(db, baseId, changed);
  const ftsMs = lap();
  // Tagging wrote the edges and moved files in and out of systems: the systems' and the status's counters follow
  // (read in slices).
  await yieldToEventLoop();
  await refreshSystemCounts(db, baseId);
  await refreshCounters(db, baseId, services.now());
  return {
    detected,
    edges: edges.report,
    assignments: { written: fresh.length, removed: stale.length },
    ftsRows,
    ms: { resolve: resolveMs, detect: detectMs, assign: assignMs, write: writeMs, fts: ftsMs },
  };
}

/** The index pass is done: nothing pending, the run idle and finished once (what detection and tagging wait for). */
export function indexComplete(state: {
  readonly status: string;
  readonly files_pending: number;
  readonly finished_at: Date | string | null;
}): boolean {
  return state.status === 'idle' && state.files_pending === 0 && state.finished_at !== null;
}

/** What one request to tag a base came to. */
export type TagOutcome =
  | { readonly ran: true; readonly report: TagReport }
  /**
   * `incomplete`: the index pass is still running; `busy`: another base is being tagged (ask again later for both);
   * `joined`: this base's run takes the request; `tagged`: this index version is tagged; `failed`: the pass failed
   * (its next pass asks again).
   */
  | { readonly ran: false; readonly reason: 'incomplete' | 'busy' | 'joined' | 'tagged' | 'failed' | 'no-index' };

/** The runs in this process: one per base, and the base whose run holds the process (`processSlot`). */
const runs = new Map<string, { again: boolean; full: boolean }>();
let processSlot: string | null = null;
/** The index version each base was last tagged at in this process (a re-run of the same version is skipped). */
const taggedVersion = new Map<string, number>();
/** A base is re-run at most this many times in a row for requests that came in during its run. */
const MAX_ROUNDS = 4;

/** Forgets what this process tagged (a test that rewrites a base by hand). */
export function forgetTagged(baseId?: string): void {
  if (baseId === undefined) taggedVersion.clear();
  else taggedVersion.delete(baseId);
}

/**
 * The one way to tag a base (see the file header). `full`: a catalogue edit (every FTS row rewritten, run even while
 * the index is still being written, never waiting for a version change).
 */
export async function runTagSystems(
  services: AppServices,
  baseId: string,
  options: { readonly full?: boolean; readonly sources?: TagSources } = {},
): Promise<TagOutcome> {
  const known = runs.get(baseId);
  if (known !== undefined) {
    known.again = true;
    known.full ||= options.full === true;
    return { ran: false, reason: 'joined' };
  }
  if (processSlot !== null) return { ran: false, reason: 'busy' };
  const slot = { again: false, full: false };
  runs.set(baseId, slot);
  processSlot = baseId;
  try {
    let full = options.full === true;
    let last: TagOutcome = { ran: false, reason: 'tagged' };
    for (let round = 0; round < MAX_ROUNDS; round += 1) {
      const state = await knowledgeDb(services.db)
        .selectFrom('knowledge_index_state')
        .select(['index_version', 'status', 'files_pending', 'finished_at'])
        .where('knowledge_base_id', '=', baseId)
        .executeTakeFirst();
      if (state === undefined) return { ran: false, reason: 'no-index' };
      if (!full && !indexComplete(state))
        return { ran: false, reason: state.status === 'failed' ? 'failed' : 'incomplete' };
      if (full || taggedVersion.get(baseId) !== state.index_version) {
        const report = await tagBase(services, baseId, options.sources, { fullFts: full });
        taggedVersion.set(baseId, state.index_version);
        last = { ran: true, report };
      }
      if (!slot.again) {
        // The index may have finished a pass while this ran (its request found this run and joined it, or came
        // before the version moved): one look at the version settles it.
        const now = await knowledgeDb(services.db)
          .selectFrom('knowledge_index_state')
          .select(['index_version', 'status', 'files_pending', 'finished_at'])
          .where('knowledge_base_id', '=', baseId)
          .executeTakeFirst();
        if (now === undefined || !indexComplete(now) || taggedVersion.get(baseId) === now.index_version) break;
      }
      full = slot.full;
      slot.again = false;
      slot.full = false;
    }
    return last;
  } finally {
    runs.delete(baseId);
    processSlot = null;
  }
}
