/**
 * Deleting a project takes what the Claude Code transfer made for it (found re-importing a broken import on apphost:
 * the deleted project's 8 notes stayed `published` and its "<name> (code)" knowledge base stayed, so the person's
 * knowledge list showed it twice). Notes anchor to a project by id and the knowledge base is linked through a table
 * that cascades away with the project, so no foreign key takes either: the memory and claude-transfer modules let go of
 * them in `releaseProject`. Through the real routes, in local mode: import + transfer two projects from the NestedGame
 * fixture, delete one; its notes and knowledge base are gone, the other project's stay (negative control).
 */
import { sql } from 'kysely';
import { rm } from 'node:fs/promises';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  CLAUDE_TRANSFER_DEFAULT_BOUNDS,
  type ClaudeTransfer,
  type CodeImportJob,
} from '../../../src/api/contract/index.ts';
import { exportClaudeTransfer } from '../../../packages/cli/src/transfer/export.ts';
import { zipFolder } from '../../../packages/cli/src/transfer/project.ts';
import { makeNestedGame, type NestedGameFixture } from '../../../packages/cli/test/fixtures/nested-game.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { LOCAL_MODULES } from '../index.ts';
import { folderOfProject } from '../project-folders/folder.ts';

const CHUNK = 1024 * 1024;
const NOW = new Date('2026-11-21T12:00:00Z');

const TOKEN = 'local-delete-release-token-0123456789abcdef';

describe('a deleted project takes its transferred notes and knowledge base with it', () => {
  let f: NestedGameFixture;
  let t: TestServer;
  let projectId = '';
  let transfer: ClaudeTransfer;
  let kept = '';

  const request = (method: string, url: string, body?: unknown) =>
    t.request(method, url, { token: TOKEN, ...(body === undefined ? {} : { body }) });
  async function call<T>(method: string, url: string, body?: unknown): Promise<T> {
    const response = await request(method, url, body);
    expect(response.statusCode, response.body).toBe(200);
    return response.json<T>();
  }
  async function upload(bytes: Uint8Array, name: string): Promise<string> {
    const { uploadId } = await call<{ uploadId: string }>('POST', '/v1/uploads', {
      name,
      mimeType: 'application/zip',
      sizeBytes: bytes.length,
    });
    for (let index = 0, offset = 0; offset < bytes.length; index += 1, offset += CHUNK) {
      const chunk = await t.request('PUT', `/v1/uploads/${uploadId}/chunks/${String(index)}`, {
        token: TOKEN,
        body: bytes.subarray(offset, offset + CHUNK),
      });
      expect(chunk.statusCode, chunk.body).toBe(204);
    }
    expect((await request('POST', `/v1/uploads/${uploadId}/complete`)).statusCode).toBe(200);
    return uploadId;
  }
  /** Imports a zip as a new project through the real route; answers the project's folder and id. */
  async function importZip(zip: Buffer, name: string): Promise<{ readonly dir: string; readonly id: string }> {
    const job = await call<CodeImportJob>('POST', '/v1/code/imports', {
      projects: [{ name, source: { kind: 'zip', uploadId: await upload(zip, `${name}.zip`) }, analysis: false }],
    });
    await t.runJobs();
    const done = await call<CodeImportJob>('GET', `/v1/code/imports/${job.id}`);
    expect(done.status, JSON.stringify(done.items)).toBe('done');
    const id = done.items[0]?.projectId ?? '';
    const dir = await folderOfProject(t.built.services, id);
    if (dir === null) throw new Error('no project folder');
    return { dir, id };
  }

  const exportOf = (fixture: NestedGameFixture, extra: Record<string, unknown> = {}) =>
    exportClaudeTransfer({
      projectPath: fixture.nested,
      claudeHome: fixture.claudeHome,
      claudeDirShown: '<fixture>',
      bounds: CLAUDE_TRANSFER_DEFAULT_BOUNDS,
      userInstructions: false,
      home: fixture.home,
      exporter: 'test',
      now: () => NOW,
      ...extra,
    });

  async function importAndTransfer(name: string): Promise<{ readonly id: string; readonly transfer: ClaudeTransfer }> {
    const bundle = await exportOf(f, { parent: 'all', exclude: ['scratch_*'] });
    const { id } = await importZip((await zipFolder(f.nested, bundle.git?.bundle ?? null)).zip, name);
    const response = await request('POST', `/v1/code/projects/${id}/claude-transfers`, {
      uploadId: await upload(bundle.zip, 'claude-transfer.zip'),
    });
    expect(response.statusCode, response.body).toBe(200);
    return { id, transfer: response.json<ClaudeTransfer>() };
  }
  const notesOf = async (id: string): Promise<number> =>
    Number(
      (
        await sql<{
          n: unknown;
        }>`select count(*) as n from memory_items where anchor_kind = 'project' and anchor_id = ${id}`.execute(
          t.built.services.db,
        )
      ).rows[0]?.n ?? 0,
    );
  const basesNamed = async (name: string): Promise<number> =>
    Number(
      (
        await sql<{ n: unknown }>`select count(*) as n from knowledge_bases where name = ${name}`.execute(
          t.built.services.db,
        )
      ).rows[0]?.n ?? 0,
    );

  beforeAll(async () => {
    f = await makeNestedGame();
    t = await testServer(
      {
        LOCAL_TOKEN: TOKEN,
        PROJECTS_ROOT: path.join(f.base, 'projects-root'),
        UPLOAD_CHUNK_BYTES: String(CHUNK),
        UPLOAD_MAX_BYTES: String(64 * 1024 * 1024),
      },
      LOCAL_MODULES,
    );
    ({ id: projectId, transfer } = await importAndTransfer('Doomed'));
    kept = (await importAndTransfer('Kept')).id;
  }, 240_000);

  afterAll(async () => {
    await t.close();
    await rm(f.base, { recursive: true, force: true });
  });

  it('the transfer made notes and a knowledge base for both projects', async () => {
    expect(transfer.status, JSON.stringify(transfer.warnings)).toBe('done');
    expect(await notesOf(projectId)).toBeGreaterThan(0);
    expect(await notesOf(kept)).toBeGreaterThan(0);
    expect(await basesNamed('Doomed (code)')).toBe(1);
    expect(await basesNamed('Kept (code)')).toBe(1);
  });

  it('deleting one takes its notes and knowledge base; the other project keeps its own', async () => {
    const deleted = await request('DELETE', `/v1/code/projects/${projectId}`);
    expect(deleted.statusCode, deleted.body).toBe(200);
    expect(await notesOf(projectId)).toBe(0);
    expect(await basesNamed('Doomed (code)')).toBe(0);
    expect(await notesOf(kept)).toBeGreaterThan(0);
    expect(await basesNamed('Kept (code)')).toBe(1);
  });
});
