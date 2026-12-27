/**
 * The upgrade from the capped transfer (A5.65; 2026-11-24). In local mode on SQLite through the real routes and jobs, a project transferred before
 * the project index: its "(code)" base holds the transfer's per-file documents (2,000 at most, the cap), and no index
 * state. Then the start's re-index (`runReindexAll`, queued at every start) and the queue drained:
 *
 *  - before   the list counts the capped transfer: 2,000 documents (what the owner saw);
 *  - midway   one run into the pass, the transfer's documents are still there, yet the list and the base's details
 *             count none of them: the index's own counters show the files done and still to do;
 *  - after    the base is the project's index: every file (more than 2,000) counted as indexed files, no document
 *             count, and the transfer's per-file documents gone the moment the pass finished (not at the next start);
 *  - chat     the base, holding no uploads, can still be switched on in a chat (its index answers);
 *  - again    a second start re-indexes nothing (idempotent): the index version and the files stay as they were.
 *
 * Mutants: the retire at the pass's end removed (./index/jobs.ts): `after` fails (the 2,000 documents stay); the
 * list counting every document (./repo.ts › baseView and detailsOf): `midway` fails; a chat's availability counting
 * ready documents only (../chat/context.ts): `chat` fails.
 */
import { randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type {
  Conversation,
  ConversationContext,
  KnowledgeBaseDetails,
  KnowledgeBaseList,
} from '../../../src/api/contract/index.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { LOCAL_ORG_ID, LOCAL_USER_ID } from '../auth/local.ts';
import { folderOfProject } from '../project-folders/folder.ts';
import { runIndexJob, runReindexAll } from './index/jobs.ts';
import { knowledgeDb } from './repo.ts';

const git = promisify(execFile);
const GIT_ID = ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', '-c', 'commit.gpgsign=false'];
/** More files than the old cap, so "every file" is visibly more than 2,000. */
const FILES = 2_150;
const CAP = 2_000;

describe('upgrading a capped transfer to the project index', () => {
  let t: TestServer;
  let root: string;
  let projectId = '';
  const baseId = randomUUID();

  const list = async () => {
    const response = await t.request('GET', '/v1/knowledge-bases');
    expect(response.statusCode).toBe(200);
    return response.json<KnowledgeBaseList>().knowledgeBases.find((base) => base.id === baseId);
  };
  const drainAll = async () => {
    for (let round = 0; round < 100; round += 1) if ((await t.runJobs()) === 0) return;
  };

  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'upgrade-reindex-'));
    t = await testServer({ PROJECTS_ROOT: root });
    const created = await t.request('POST', '/v1/code/projects', { body: { name: 'Big', source: { kind: 'empty' } } });
    projectId = created.json<{ id: string }>().id;
    const dir = (await folderOfProject(t.built.services, projectId)) ?? '';
    await writeFile(path.join(dir, 'CLAUDE.md'), '# Big\n\nA project larger than the old cap.\n');
    for (let i = 0; i < FILES; i += 1) {
      const folder = path.join(dir, 'src', `m${String(i % 50)}`);
      await mkdir(folder, { recursive: true });
      await writeFile(path.join(folder, `f${String(i)}.ts`), `export const value${String(i)} = ${String(i)};\n`);
    }
    await git('git', ['-C', dir, ...GIT_ID, 'add', '-A']);
    await git('git', ['-C', dir, ...GIT_ID, 'commit', '--quiet', '--no-verify', '-m', 'fixture']);

    // What a transfer before the project index left: the "(code)" base, its link, and CAP per-file documents.
    const db = knowledgeDb(t.handle.db);
    const now = new Date();
    await db
      .insertInto('knowledge_bases')
      .values({
        id: baseId,
        org_id: LOCAL_ORG_ID,
        owner_id: LOCAL_USER_ID,
        name: 'Big (code)',
        description: '',
        created_at: now,
        updated_at: now,
      })
      .execute();
    await sql`insert into claude_transfer_knowledge (project_id, knowledge_base_id) values (${projectId}, ${baseId})`.execute(
      t.handle.db,
    );
    for (let i = 0; i < CAP; i += 1) {
      const documentId = randomUUID();
      await db
        .insertInto('knowledge_documents')
        .values({
          id: documentId,
          knowledge_base_id: baseId,
          org_id: LOCAL_ORG_ID,
          attachment_id: null,
          name: `src/m${String(i % 50)}/f${String(i)}.ts`,
          mime_type: 'text/plain',
          size_bytes: 30,
          status: 'ready',
          chunk_count: 1,
          error: null,
          added_at: now,
        })
        .execute();
      await sql`insert into claude_transfer_knowledge_files (project_id, path, content_sha, document_id)
        values (${projectId}, ${`src/m${String(i % 50)}/f${String(i)}.ts`}, ${'sha'}, ${documentId})`.execute(
        t.handle.db,
      );
    }
  }, 300_000);

  afterAll(async () => {
    await t.close();
    await rm(root, { recursive: true, force: true });
  });

  it('before: the list counts the capped transfer', async () => {
    const base = await list();
    expect(base?.documentCount).toBe(CAP);
    expect(base?.index).toBeUndefined();
  });

  const transferDocuments = async () =>
    (
      await sql<{
        n: number;
      }>`select count(*) as n from knowledge_documents where knowledge_base_id = ${baseId}`.execute(t.handle.db)
    ).rows[0]?.n;

  it('midway: one run into the pass, the transfer’s documents are kept yet counted nowhere', async () => {
    const { projects } = await runReindexAll(t.built.services);
    expect(projects).toBeGreaterThanOrEqual(1);
    // the start's queued run, by hand and smaller, so the pass is still under way (its continuation is queued)
    const run = await runIndexJob(t.built.services, { baseId, mode: 'changed' }, { maxFiles: 500 });
    expect(run.finished).toBe(false);
    expect(await transferDocuments()).toBe(CAP);
    const base = await list();
    expect(base?.index?.status).toBe('indexing');
    expect(base?.index?.filesIndexed).toBeGreaterThan(0);
    expect(base?.index?.filesIndexed).toBeLessThanOrEqual(500);
    expect(base?.index?.filesPending).toBeGreaterThan(0);
    expect(base?.documentCount).toBe(0);
    expect(base?.readyCount).toBe(0);
    const details = await t.request('GET', `/v1/knowledge-bases/${baseId}`);
    expect(details.statusCode).toBe(200);
    const shown = details.json<KnowledgeBaseDetails>();
    expect(shown.documents).toEqual([]);
    expect(shown.documentCount).toBe(0);
    expect(shown.codeIndex?.files.pending).toBeGreaterThan(0);
  }, 300_000);

  it('after: every file is indexed and counted, and the per-file documents are gone at the pass’s end', async () => {
    await drainAll();
    const base = await list();
    expect(base?.index?.status).toBe('idle');
    expect(base?.index?.filesIndexed).toBe(FILES + 1); // + CLAUDE.md
    expect(base?.index?.filesPending).toBe(0);
    expect(base?.documentCount).toBe(0);
    expect(await transferDocuments()).toBe(0);
  }, 300_000);

  it('chat: the index base, with no uploads, can be switched on in a chat', async () => {
    const created = await t.request('POST', '/v1/conversations', { body: {} });
    expect(created.statusCode, created.body).toBe(200);
    const conversation = created.json<Conversation>();
    const context = await t.request('GET', `/v1/conversations/${conversation.id}/context`);
    expect(context.statusCode, context.body).toBe(200);
    const offered = context.json<ConversationContext>().knowledgeBases.find((base) => base.id === baseId);
    expect(offered).toMatchObject({ available: true });
  });

  it('again: a second start re-indexes nothing', async () => {
    const before = await knowledgeDb(t.handle.db)
      .selectFrom('knowledge_index_state')
      .select(['index_version', 'files_indexed'])
      .where('knowledge_base_id', '=', baseId)
      .executeTakeFirstOrThrow();
    await runReindexAll(t.built.services);
    await drainAll();
    const after = await knowledgeDb(t.handle.db)
      .selectFrom('knowledge_index_state')
      .select(['index_version', 'files_indexed'])
      .where('knowledge_base_id', '=', baseId)
      .executeTakeFirstOrThrow();
    expect(after).toEqual(before);
  }, 300_000);
});
