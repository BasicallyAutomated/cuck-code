/**
 * Test support: a project index written by the index writer itself (server/features/knowledge-bases/index/write.ts),
 * for the systems and symbols proofs to run against the real tables: each file through the real analyzer registry
 * (`analyzerFor`) and `writeFile` (its row, its chunks and their FTS rows, its symbols and trigram names, the raw
 * edges the code analyzer reports). Only the base and its index state are planted here.
 */
import { createHash, randomUUID } from 'node:crypto';
import type { Kysely } from 'kysely';
import type { KnowledgeFileKind } from '../../src/api/contract/knowledge-index.ts';
import type { CoreTables } from '../core/db/database.ts';
import { analyzerFor } from '../features/knowledge-bases/index/analyzers.ts';
import { knowledgeDb } from '../features/knowledge-bases/repo.ts';
import { writeFile } from '../features/knowledge-bases/index/write.ts';
import { isTestPath, languageOf } from '../features/knowledge-bases/symbols/languages.ts';

export function fixtureKindOf(path: string): KnowledgeFileKind {
  if (/\.(md|mdx|rst|txt)$/i.test(path)) return 'doc';
  if (isTestPath(path)) return 'test';
  if (languageOf(path) !== null) return 'code';
  if (/\.(json|ya?ml|toml)$/i.test(path)) return 'config';
  return 'other';
}

const sha = (text: string) => createHash('sha256').update(text).digest('hex');

/** Writes a project index for `files` (path → text) and answers its base id. */
export async function writeFixtureIndex(
  core: Kysely<CoreTables>,
  options: {
    readonly orgId: string;
    readonly projectId: string | null;
    readonly name: string;
    readonly files: Readonly<Record<string, string>>;
    readonly now?: Date;
  },
): Promise<string> {
  const db = knowledgeDb(core);
  const now = options.now ?? new Date();
  const baseId = randomUUID();
  await db
    .insertInto('knowledge_bases')
    .values({
      id: baseId,
      org_id: options.orgId,
      owner_id: null,
      name: options.name,
      description: '',
      created_at: now,
      updated_at: now,
    })
    .execute();
  await db
    .insertInto('knowledge_index_state')
    .values({
      knowledge_base_id: baseId,
      org_id: options.orgId,
      project_id: options.projectId,
      root_kind: 'folder',
      status: 'idle',
      index_version: 1,
      head_commit: null,
      dirty_hash: null,
      files_total: Object.keys(options.files).length,
      files_indexed: Object.keys(options.files).length,
      files_pending: 0,
      files_skipped: 0,
      chunks_total: 0,
      chunks_embeddable: 0,
      chunks_embedded: 0,
      symbols_total: 0,
      edges_total: 0,
      embed_model: null,
      embed_dims: null,
      vectors_off_reason: null,
      embed_estimate_usd: null,
      embed_approved_usd: null,
      skipped_json: '{}',
      last_error: null,
      started_at: now,
      finished_at: now,
      updated_at: now,
    })
    .execute();
  for (const [path, text] of Object.entries(options.files))
    await writeFixtureFile(core, baseId, options.orgId, path, text, now);
  return baseId;
}

/**
 * One file (re)written through the index writer itself (../features/knowledge-bases/index/write.ts › writeFile, in one
 * transaction as the index run does): the file keeps its id when its path is already there, and its chunks and FTS
 * rows are written by the writer's own builder (the FTS proofs compare against exactly those rows).
 */
export async function writeFixtureFile(
  core: Kysely<CoreTables>,
  baseId: string,
  orgId: string,
  path: string,
  text: string,
  now: Date = new Date(),
): Promise<string> {
  const kind = fixtureKindOf(path);
  const language = languageOf(path);
  const analysis = await analyzerFor({ path, language, kind }).analyze({ path, language, kind, text });
  const written = await knowledgeDb(core)
    .transaction()
    .execute((trx) =>
      writeFile(
        trx,
        {
          baseId,
          orgId,
          path,
          sha: `sha256:${sha(text)}`,
          language,
          kind,
          state: 'indexed',
          rule: null,
          embedPolicy: 'full',
          size: Buffer.byteLength(text),
          truncated: false,
        },
        analysis,
        [],
        now,
      ),
    );
  return written.fileId;
}
