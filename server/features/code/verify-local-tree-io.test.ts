/**
 * The file tree's writes never hold the one SQLite connection through file IO (2026-11-25, apphost): placing a
 * 287-byte upload into a project held the request's transaction through the storage limit's walk of the whole
 * projects root (152k files, 22 s), every other request waited behind it until the connection guard failed them
 * ("waited 10 s for the database connection"), and the engine stopped answering.
 *
 * On the real engine (local mode, SQLite, one connection), through HTTP: a file uploaded through /v1/uploads and
 * placed into a project (/v1/code/projects/:id/uploads), and a new file saved from the tree, each while the slow
 * part is made slow on purpose (the stored bytes, the limit's walk). Another request made meanwhile must answer at
 * once, the placed or saved file reads back, and a subject with no limit is never walked at all. Negative control:
 * the code before this fix (the IO inside the route's transaction, the walk before the limit) makes that other
 * request wait for the whole slow part (and, past 10 s, fail with the guard's timeout).
 */
import type { Readable } from 'node:stream';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { CodeFile, CodeProject, CodeUploadPlaced } from '../../../src/api/contract/index.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { limitSeams } from '../storage/limits.ts';

/** How long the slow part takes; the other request must answer well inside it. */
const SLOW_MS = 1500;
const ANSWER_WITHIN_MS = 600;
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function harness(env: Readonly<Record<string, string>>) {
  const state: { t: TestServer; project: CodeProject } = {} as never;
  const call = (method: string, url: string, body?: unknown) =>
    state.t.request(method, url, { token: state.t.local.accessToken, ...(body === undefined ? {} : { body }) });

  beforeAll(async () => {
    state.t = await testServer(env);
    const created = await call('POST', '/v1/code/projects', { name: 'Site', source: { kind: 'empty' } });
    expect(created.statusCode, created.body).toBe(200);
    state.project = created.json<CodeProject>();
  });
  afterAll(async () => {
    await state.t.close();
  });
  afterEach(() => {
    limitSeams.slowDisk = undefined;
    vi.restoreAllMocks();
  });

  async function upload(text: string): Promise<string> {
    const bytes = new TextEncoder().encode(text);
    const session = (
      await call('POST', '/v1/uploads', { name: 'prompt.txt', mimeType: 'text/plain', sizeBytes: bytes.length })
    ).json<{ uploadId: string }>();
    const put = await state.t.request('PUT', `/v1/uploads/${session.uploadId}/chunks/0`, {
      token: state.t.local.accessToken,
      body: bytes,
    });
    expect(put.statusCode, put.body).toBe(204);
    const done = await call('POST', `/v1/uploads/${session.uploadId}/complete`);
    expect(done.statusCode, done.body).toBe(200);
    return session.uploadId;
  }

  /** Runs `slow` and, once it is under way, another request that needs the connection: how long that one took. */
  async function meanwhile<T>(slow: () => Promise<T>): Promise<{ result: T; otherMs: number; otherStatus: number }> {
    const started = slow();
    await sleep(200);
    const at = Date.now();
    const other = await call('GET', '/v1/code/projects?limit=50');
    const otherMs = Date.now() - at;
    return { result: await started, otherMs, otherStatus: other.statusCode };
  }

  const readBack = async (path: string) => {
    const read = await call('GET', `/v1/code/projects/${state.project.id}/file?path=${encodeURIComponent(path)}`);
    expect(read.statusCode, read.body).toBe(200);
    return read.json<CodeFile>().content;
  };

  return { state, call, upload, meanwhile, readBack };
}

describe('placing an upload and saving a file, no storage limit (local mode, SQLite)', () => {
  const h = harness({});

  it('places an upload while the stored bytes are slow; another request answers meanwhile; nothing is walked', async () => {
    const id = await h.upload('Build me a landing page.\n');
    const storage = h.state.t.built.services.storage;
    const original = storage.get.bind(storage);
    vi.spyOn(storage, 'get').mockImplementation(async (key: string): Promise<Readable> => {
      await sleep(SLOW_MS);
      return original(key);
    });
    const walks = limitSeams.walks;
    const started = Date.now();
    const { result, otherMs, otherStatus } = await h.meanwhile(() =>
      h.call('POST', `/v1/code/projects/${h.state.project.id}/uploads`, { uploadId: id, path: 'prompt.txt' }),
    );
    expect(result.statusCode, result.body).toBe(200);
    expect(result.json<CodeUploadPlaced>().outcome).toBe('created');
    expect(otherStatus).toBe(200);
    expect(otherMs).toBeLessThan(ANSWER_WITHIN_MS);
    expect(Date.now() - started).toBeLessThan(SLOW_MS + 3000);
    // No limit: the projects root is never measured.
    expect(limitSeams.walks).toBe(walks);
    expect(await h.readBack('prompt.txt')).toBe('Build me a landing page.\n');
  });
});

describe('placing an upload and saving a file, with a storage limit (local mode, SQLite)', () => {
  const h = harness({ STORAGE_ORG_LIMIT_BYTES: String(1024 * 1024 * 1024) });

  it('places an upload while the limit’s walk is slow; another request answers meanwhile', async () => {
    const id = await h.upload('Second prompt.\n');
    limitSeams.slowDisk = () => sleep(SLOW_MS);
    const walks = limitSeams.walks;
    const { result, otherMs, otherStatus } = await h.meanwhile(() =>
      h.call('POST', `/v1/code/projects/${h.state.project.id}/uploads`, { uploadId: id, path: 'docs/prompt.txt' }),
    );
    expect(result.statusCode, result.body).toBe(200);
    expect(otherStatus).toBe(200);
    expect(otherMs).toBeLessThan(ANSWER_WITHIN_MS);
    expect(limitSeams.walks).toBe(walks + 1);
    expect(await h.readBack('docs/prompt.txt')).toBe('Second prompt.\n');
  });

  it('saves a new file while the limit’s walk is slow; another request answers meanwhile', async () => {
    limitSeams.slowDisk = () => sleep(SLOW_MS);
    const { result, otherMs, otherStatus } = await h.meanwhile(() =>
      h.call('PUT', `/v1/code/projects/${h.state.project.id}/file`, {
        path: 'notes/todo.md',
        content: '- ship it\n',
        baseEtag: null,
      }),
    );
    expect(result.statusCode, result.body).toBe(200);
    expect(otherStatus).toBe(200);
    expect(otherMs).toBeLessThan(ANSWER_WITHIN_MS);
    expect(await h.readBack('notes/todo.md')).toBe('- ship it\n');
  });

  it('still refuses bytes past the limit (the walk moved, it did not go away)', async () => {
    const tight = await testServer({ STORAGE_ORG_LIMIT_BYTES: '10' });
    try {
      const call = (method: string, url: string, body?: unknown) =>
        tight.request(method, url, { token: tight.local.accessToken, ...(body === undefined ? {} : { body }) });
      const created = (
        await call('POST', '/v1/code/projects', { name: 'Tight', source: { kind: 'empty' } })
      ).json<CodeProject>();
      const saved = await call('PUT', `/v1/code/projects/${created.id}/file`, {
        path: 'big.txt',
        content: 'more than ten bytes',
        baseEtag: null,
      });
      expect(saved.statusCode, saved.body).toBe(403);
      expect(saved.body).toContain('quota_exceeded');
    } finally {
      await tight.close();
    }
  });
});
