/**
 * One run of the `knowledge-bases.index` job (docs/architecture/knowledge-index.md › Jobs): enumerate the project,
 * compare `(path, blob_sha)` with `knowledge_files`, remove what left, then (re)analyze new and changed files in
 * priority order until the run's budget (INDEX_RUN_FILES files or INDEX_RUN_MS, counted from after the enumeration, and
 * at least one file a run so a continuation always makes progress) is spent. Reading and analyzing run outside any
 * transaction; each file's rows are one short transaction, with a turn of the event loop between files (the SQLite
 * driver is synchronous: without it a run would hold every request for its whole budget). An unchanged file is never
 * read.
 *
 * `mode: 'full'` re-analyzes every file once in the pass that starts at `passStartedAt` (a file indexed since then is
 * done), so a pass spread over several runs never repeats a file. A run reports whether the pass is finished; the job
 * queues the next run when it is not.
 *
 * `source` is where the files come from: the project folder (git or a walk), or anything else that can enumerate and
 * read (the eval reads a pinned commit with `git cat-file`).
 */
import { constants, open, realpath } from 'node:fs/promises';
import { sql } from 'kysely';
import path from 'node:path';
import { yieldToEventLoop } from '../../../core/jobs/yield.ts';
import type { AppServices } from '../../../core/module.ts';
import type { KnowledgeDb } from '../repo.ts';
import { knowledgeDb } from '../repo.ts';
import { ANALYZERS, analyzerFor, LINES_ANALYZER, type Analysis, type Analyzer } from './analyzers.ts';
import {
  byContent,
  byPath,
  MAX_FILE_BYTES_INDEXED,
  priorityOf,
  kindOf,
  skip,
  type Classification,
} from './classify.ts';
import { enumerateProject, type EnumeratedFile, type Enumeration } from './enumerate.ts';
import { removeFiles, writeChunks, writeFile } from './write.ts';

/** A run works on at most this many files … */
export const INDEX_RUN_FILES = 400;
/** … or for at most this long, then queues the next run. */
export const INDEX_RUN_MS = 20_000;
/**
 * A file of more chunks than this is written a batch per transaction, with a turn of the event loop between them
 * (each chunk writes its row and its FTS row: 200 held the connection about a second on AutoHUB's index).
 */
export const WRITE_BATCH_CHUNKS = 50;
/** An analyzer taking longer than this on one file is replaced by `lines` for it. */
const ANALYZE_BUDGET_MS = 2_000;

export interface IndexSource {
  readonly kind: 'git' | 'folder';
  enumerate(): Promise<Enumeration>;
  /** The file's first `max` bytes (all of it when smaller). */
  read(relative: string, max: number): Promise<Uint8Array>;
}

/** A file's `blob_sha` when it failed to index: compared as its real sha, so it is tried again once it changes. */
export const FAILED_PREFIX = 'failed:';

/**
 * The project folder as a source (git when it is a checkout's top, else the import's walk). A read never follows a
 * link: the file is opened with O_NOFOLLOW, and its real path must lie inside the folder's (a linked directory on the
 * way is refused too), so nothing outside the project is ever read.
 */
export function folderSource(dir: string, dataFolder: string | null = null): IndexSource {
  let kind: 'git' | 'folder' = 'git';
  let rootReal: Promise<string> | null = null;
  return {
    get kind() {
      return kind;
    },
    async enumerate() {
      const enumeration = await enumerateProject(dir, dataFolder);
      kind = enumeration.root;
      return enumeration;
    },
    async read(relative, max) {
      const full = path.join(dir, ...relative.split('/'));
      rootReal ??= realpath(dir);
      const [root, real] = await Promise.all([rootReal, realpath(full)]);
      if (!real.startsWith(`${root}${path.sep}`)) throw new Error(`${relative} lies outside the project`);
      const handle = await open(full, constants.O_RDONLY | constants.O_NOFOLLOW);
      try {
        const size = (await handle.stat()).size;
        const buffer = new Uint8Array(Math.min(size, max));
        let at = 0;
        while (at < buffer.length) {
          const { bytesRead } = await handle.read(buffer, at, buffer.length - at, at);
          if (bytesRead === 0) break;
          at += bytesRead;
        }
        return buffer.subarray(0, at);
      } finally {
        await handle.close();
      }
    },
  };
}

export interface IndexRunOptions {
  readonly baseId: string;
  readonly orgId: string;
  readonly mode: 'changed' | 'full';
  /** When the full pass started (files indexed since are done). */
  readonly passStartedAt: Date | null;
  readonly source: IndexSource;
  /** The app's data folder, root-relative (`.cuckcode`). */
  readonly dataFolder: string;
  readonly maxFiles?: number;
  readonly maxMs?: number;
  readonly analyzers?: readonly Analyzer[];
  /** The system keys of a file, for its chunk headers (the systems lane; none by default). */
  readonly systemsOf?: (db: KnowledgeDb, fileId: string | null, path: string) => Promise<readonly string[]>;
  /** An enumeration to reuse (a continuation of the same pass, read moments ago). */
  readonly enumeration?: Enumeration;
}

export interface IndexRunResult {
  readonly enumeration: Enumeration;
  /** Files (re)written this run. */
  readonly written: readonly string[];
  readonly removed: number;
  /** Files still to do after this run (0: the pass is finished). */
  readonly remaining: number;
  /** Rows changed (an index_version bump is due). */
  readonly changed: boolean;
  /** The longest single file transaction, in ms (the one connection was held this long at most). */
  readonly maxWriteMs: number;
}

async function analyze(analyzers: readonly Analyzer[], input: Parameters<Analyzer['analyze']>[0]): Promise<Analysis> {
  const analyzer = analyzerFor(input, analyzers);
  const started = Date.now();
  try {
    const analysis = await analyzer.analyze(input);
    if (Date.now() - started <= ANALYZE_BUDGET_MS || analyzer === LINES_ANALYZER) return analysis;
  } catch {
    // an analyzer that fails on a file: the file is still indexed by lines
  }
  return { ...(await LINES_ANALYZER.analyze(input)), fallback: true };
}

/** One run. Never throws for one bad file: the file is recorded as skipped (binary) and the run goes on. */
export async function indexRun(services: AppServices, options: IndexRunOptions): Promise<IndexRunResult> {
  const db = knowledgeDb(services.db);
  const maxFiles = options.maxFiles ?? INDEX_RUN_FILES;
  const maxMs = options.maxMs ?? INDEX_RUN_MS;
  const enumeration = options.enumeration ?? (await options.source.enumerate());
  // The budget counts the work on files only: a slow enumeration (a large checkout) must not leave none for them.
  const started = Date.now();
  const known = await db
    .selectFrom('knowledge_files')
    .select(['id', 'path', 'blob_sha', 'indexed_at'])
    .where('knowledge_base_id', '=', options.baseId)
    .execute();
  const byKnownPath = new Map(known.map((row) => [row.path, row]));
  const present = new Set(enumeration.files.map((file) => file.path));
  const gone = known.filter((row) => !present.has(row.path)).map((row) => row.id);
  let maxWriteMs = 0;
  if (gone.length > 0) {
    for (let i = 0; i < gone.length; i += 200) {
      if (i > 0) await yieldToEventLoop();
      const t0 = Date.now();
      await services.db
        .transaction()
        .execute((tx) => removeFiles(knowledgeDb(tx), options.baseId, gone.slice(i, i + 200)));
      maxWriteMs = Math.max(maxWriteMs, Date.now() - t0);
    }
  }
  const pass = options.passStartedAt?.getTime() ?? 0;
  const todo = enumeration.files
    .filter((file) => {
      const before = byKnownPath.get(file.path);
      if (before === undefined) return true;
      const known = before.blob_sha.startsWith(FAILED_PREFIX)
        ? before.blob_sha.slice(FAILED_PREFIX.length)
        : before.blob_sha;
      if (known !== file.sha) return true;
      return options.mode === 'full' && (before.indexed_at === null || before.indexed_at.getTime() < pass);
    })
    .map((file) => ({ file, priority: priorityOf(file.path, kindOf(file.path)) }))
    .sort((a, b) => a.priority - b.priority || (a.file.path < b.file.path ? -1 : 1))
    .map((entry) => entry.file);

  const analyzers = options.analyzers ?? ANALYZERS;
  const written: string[] = [];
  let done = 0;
  for (const file of todo) {
    if (done > 0 && (done >= maxFiles || Date.now() - started >= maxMs)) break;
    await yieldToEventLoop();
    done += 1;
    const result = await indexOne(services, options, file, analyzers).catch(async (error: unknown) => {
      services.log.warn({ err: error, path: file.path }, 'knowledge index: a file could not be indexed');
      return recordFailure(services, options, file);
    });
    maxWriteMs = Math.max(maxWriteMs, result?.writeMs ?? 0);
    if (result !== null) written.push(result.fileId);
  }
  return {
    enumeration,
    written,
    removed: gone.length,
    remaining: todo.length - done,
    changed: written.length > 0 || gone.length > 0,
    maxWriteMs,
  };
}

/**
 * A file that failed (its read or its write) is still listed: a skipped row under `unreadable`, its sha marked
 * FAILED_PREFIX so it is tried again once it changes, and its old chunks gone. Null when even that cannot be written.
 */
async function recordFailure(
  services: AppServices,
  options: IndexRunOptions,
  file: EnumeratedFile,
): Promise<{ readonly fileId: string; readonly writeMs: number } | null> {
  const verdict = skip(file.path, 'unreadable');
  const t0 = Date.now();
  try {
    const out = await services.db.transaction().execute((tx) =>
      writeFile(
        knowledgeDb(tx),
        {
          baseId: options.baseId,
          orgId: options.orgId,
          path: file.path,
          sha: `${FAILED_PREFIX}${file.sha}`,
          language: verdict.language,
          kind: verdict.kind,
          state: verdict.state,
          rule: verdict.rule,
          embedPolicy: verdict.embedPolicy,
          size: file.size,
          truncated: false,
        },
        null,
        [],
        services.now(),
      ),
    );
    return { fileId: out.fileId, writeMs: Date.now() - t0 };
  } catch (error) {
    services.log.warn({ err: error, path: file.path }, 'knowledge index: a failed file could not be recorded');
    return null;
  }
}

/** Reads, classifies, analyzes and writes one file; the write is one transaction. */
async function indexOne(
  services: AppServices,
  options: IndexRunOptions,
  file: EnumeratedFile,
  analyzers: readonly Analyzer[],
): Promise<{ readonly fileId: string; readonly writeMs: number }> {
  const facts = {
    path: file.path,
    mode: file.mode,
    ...(file.unreadable === true ? { unreadable: true } : {}),
    size: file.size,
    dataFolder: options.dataFolder,
    linguistVendored: file.linguistVendored,
    linguistGenerated: file.linguistGenerated,
  };
  let verdict: Classification | null = byPath(facts);
  let analysis: Analysis | null = null;
  if (verdict?.state !== 'skipped') {
    const bytes = await options.source.read(file.path, MAX_FILE_BYTES_INDEXED);
    if (verdict === null) verdict = byContent(facts, bytes);
    else if (verdict.rule === 'generated') {
      // a generated path: still never binary garbage
      const content = byContent(facts, bytes);
      if (content.state === 'skipped') verdict = content;
    }
    if (verdict.state !== 'skipped') {
      const text = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
      analysis = await analyze(analyzers, { path: file.path, language: verdict.language, kind: verdict.kind, text });
    }
  }
  const kdb = knowledgeDb(services.db);
  const existing = await kdb
    .selectFrom('knowledge_files')
    .select('id')
    .where('knowledge_base_id', '=', options.baseId)
    .where('path', '=', file.path)
    .executeTakeFirst();
  const systems = options.systemsOf === undefined ? [] : await options.systemsOf(kdb, existing?.id ?? null, file.path);
  const final = verdict;
  const fileFacts = {
    baseId: options.baseId,
    orgId: options.orgId,
    path: file.path,
    sha: file.sha,
    language: final.language,
    kind: final.kind,
    state: final.state,
    rule: final.rule,
    embedPolicy: final.embedPolicy,
    size: file.size,
    truncated: final.truncated,
  };
  const chunks = analysis?.chunks ?? [];
  let writeMs = 0;
  const timed = async <T>(work: () => Promise<T>): Promise<T> => {
    const t0 = Date.now();
    const value = await work();
    writeMs = Math.max(writeMs, Date.now() - t0);
    return value;
  };
  if (analysis === null || chunks.length <= WRITE_BATCH_CHUNKS) {
    const out = await timed(() =>
      services.db
        .transaction()
        .execute((tx) => writeFile(knowledgeDb(tx), fileFacts, analysis, systems, services.now())),
    );
    return { fileId: out.fileId, writeMs };
  }
  // A huge file: its first batch with the file row (marked pending, so a crash midway is redone), then a short
  // transaction per further batch, then the real hash: the one connection is never held for long.
  const pending = { ...fileFacts, sha: `pending:${file.sha}`, state: 'pending' as const };
  const first = await timed(() =>
    services.db
      .transaction()
      .execute((tx) =>
        writeFile(
          knowledgeDb(tx),
          pending,
          { ...analysis, chunks: chunks.slice(0, WRITE_BATCH_CHUNKS) },
          systems,
          services.now(),
        ),
      ),
  );
  const symbolIds = (
    await knowledgeDb(services.db)
      .selectFrom('knowledge_symbols')
      .select('id')
      .where('file_id', '=', first.fileId)
      .orderBy(sql`rowid`)
      .execute()
  ).map((row) => row.id);
  for (let at = WRITE_BATCH_CHUNKS; at < chunks.length; at += WRITE_BATCH_CHUNKS) {
    await yieldToEventLoop();
    await timed(() =>
      services.db.transaction().execute((tx) =>
        writeChunks(knowledgeDb(tx), pending, first.fileId, chunks.slice(at, at + WRITE_BATCH_CHUNKS), at, {
          symbolIds,
          systems,
          imports: analysis.imports,
        }),
      ),
    );
  }
  await timed(() =>
    knowledgeDb(services.db)
      .updateTable('knowledge_files')
      .set({ blob_sha: file.sha, state: final.state })
      .where('id', '=', first.fileId)
      .execute(),
  );
  return { fileId: first.fileId, writeMs };
}
