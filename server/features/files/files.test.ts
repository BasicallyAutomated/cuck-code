/**
 * The drive over HTTP (src/api/contract/files.ts): folders, filing uploads, listings in order, rename, delete. On both
 * dialects (L.7): the old hosted build with two people in two organisations, local mode with the app's one person (whose
 * drive is the only one; the other-organisation check is the old hosted build's).
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { CursorPage, FileDetails, FileEntry } from '../../../src/api/contract/index.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { LOCAL_USER_ID } from '../auth/local.ts';
import { uploadsDb } from '../uploads/repo.ts';

const TOKEN = randomBytes(24).toString('hex');

interface Envelope {
  error: { code: string };
}

describe(`files`, () => {
  let t: TestServer;
  const alice = { accessToken: TOKEN, userId: LOCAL_USER_ID };
  beforeAll(async () => {
    t = await testServer({ LOCAL_TOKEN: TOKEN });
  });
  afterAll(async () => t.close());

  const folder = async (token: string, name: string, parentId: string | null = null) => {
    const response = await t.request('POST', '/v1/folders', { token, body: { name, parentId } });
    expect(response.statusCode).toBe(200);
    return response.json<FileEntry>();
  };
  async function file(token: string, name: string, text: string, folderId: string | null = null) {
    const bytes = new TextEncoder().encode(text);
    const session = (
      await t.request('POST', '/v1/uploads', {
        token,
        body: { name, mimeType: 'text/plain', sizeBytes: bytes.length },
      })
    ).json<{ uploadId: string }>();
    await t.request('PUT', `/v1/uploads/${session.uploadId}/chunks/0`, { token, body: bytes });
    const attachment = (await t.request('POST', `/v1/uploads/${session.uploadId}/complete`, { token })).json<{
      id: string;
    }>();
    const response = await t.request('POST', '/v1/files', { token, body: { attachmentId: attachment.id, folderId } });
    expect(response.statusCode).toBe(200);
    return response.json<FileEntry>();
  }
  const list = async (token: string, query: string) => {
    const response = await t.request('GET', `/v1/files?${query}`, { token });
    expect(response.statusCode).toBe(200);
    return response.json<CursorPage<FileEntry>>();
  };
  /** Display order: pages reversed, oldest page last. */
  async function shown(token: string, query: string, limit = 2): Promise<string[]> {
    const names: string[] = [];
    let page = await list(token, `limit=${String(limit)}&${query}`);
    for (;;) {
      names.push(...page.data.map((entry) => entry.name).reverse());
      if (page.prevCursor === null) return names;
      page = await list(token, `limit=${String(limit)}&before=${page.prevCursor}&${query}`);
    }
  }

  it('makes folders, files uploads into them, and lists folders first in each order', async () => {
    const docs = await folder(alice.accessToken, 'Docs');
    expect(docs).toMatchObject({ kind: 'folder', itemCount: 0, parentId: null, mimeType: null, url: null });
    await folder(alice.accessToken, 'archive');
    await file(alice.accessToken, 'big.txt', 'x'.repeat(50));
    await file(alice.accessToken, 'a.txt', 'small');
    const inside = await file(alice.accessToken, 'inside.txt', 'hello', docs.id);
    expect(inside).toMatchObject({
      kind: 'file',
      parentId: docs.id,
      mimeType: 'text/plain',
      sizeBytes: 5,
      itemCount: null,
    });
    expect(inside.url).toContain('/blobs/');

    expect(await shown(alice.accessToken, 'sort=name')).toEqual(['archive', 'Docs', 'a.txt', 'big.txt']);
    expect(await shown(alice.accessToken, 'sort=size')).toEqual(['archive', 'Docs', 'big.txt', 'a.txt']);
    expect(await shown(alice.accessToken, 'sort=updated')).toEqual(['Docs', 'archive', 'a.txt', 'big.txt']);
    expect(await shown(alice.accessToken, `folderId=${docs.id}`)).toEqual(['inside.txt']);
    expect(await shown(alice.accessToken, 'flat=true')).toEqual(['a.txt', 'big.txt', 'inside.txt']);
    expect(await shown(alice.accessToken, 'q=SID')).toEqual(['inside.txt']);
    expect(await shown(alice.accessToken, `ownerId=${alice.userId}`)).toEqual(['a.txt', 'big.txt', 'inside.txt']);

    const details = (
      await t.request('GET', `/v1/files/${inside.id}`, { token: alice.accessToken })
    ).json<FileDetails>();
    expect(details.ancestors).toEqual([{ id: docs.id, name: 'Docs' }]);
    const refreshed = (
      await t.request('GET', `/v1/files/${docs.id}`, { token: alice.accessToken })
    ).json<FileDetails>();
    expect(refreshed).toMatchObject({ itemCount: 1, ancestors: [] });
  });

  it('refuses blank and taken names and parents that are not folders', async () => {
    const parent = await folder(alice.accessToken, 'Parent');
    const leaf = await file(alice.accessToken, 'leaf.txt', 'leaf', parent.id);
    const create = (name: string, parentId: string | null) =>
      t.request('POST', '/v1/folders', { token: alice.accessToken, body: { name, parentId } });
    expect((await create('  ', parent.id)).json<Envelope>().error.code).toBe('validation');
    expect((await create('LEAF.TXT', parent.id)).json<Envelope>().error.code).toBe('conflict');
    expect((await create('child', leaf.id)).json<Envelope>().error.code).toBe('validation');
    expect((await create('child', randomUUID())).statusCode).toBe(404);
    const rename = (id: string, name: string) =>
      t.request('PATCH', `/v1/files/${id}`, { token: alice.accessToken, body: { name } });
    expect((await rename(leaf.id, ' renamed.txt ')).json<FileEntry>().name).toBe('renamed.txt');
    expect((await rename(leaf.id, 'Renamed.txt')).statusCode).toBe(200);
    await folder(alice.accessToken, 'Sibling', parent.id);
    expect((await rename(leaf.id, 'sibling')).json<Envelope>().error.code).toBe('conflict');
    expect((await rename(randomUUID(), 'x')).statusCode).toBe(404);
    expect(
      (await t.request('GET', '/v1/files/conformance-kit-missing-id', { token: alice.accessToken })).statusCode,
    ).toBe(404);
    const missing = await t.request('POST', '/v1/files', {
      token: alice.accessToken,
      body: { attachmentId: randomUUID(), folderId: null },
    });
    expect(missing.json<Envelope>().error.code).toBe('not_found');
  });

  it('deletes a folder with everything inside, releasing the uploads', async () => {
    const top = await folder(alice.accessToken, 'Doomed');
    const sub = await folder(alice.accessToken, 'Sub', top.id);
    const deep = await file(alice.accessToken, 'deep.txt', 'deep', sub.id);
    const refs = () =>
      uploadsDb(t.handle.db)
        .selectFrom('attachment_refs')
        .select('owner_id')
        .where('owner_kind', '=', 'file')
        .where('owner_id', '=', deep.id)
        .execute();
    expect(await refs()).toHaveLength(1);
    expect((await t.request('DELETE', `/v1/files/${top.id}`, { token: alice.accessToken })).statusCode).toBe(204);
    for (const id of [top.id, sub.id, deep.id]) {
      expect((await t.request('GET', `/v1/files/${id}`, { token: alice.accessToken })).statusCode).toBe(404);
    }
    expect(await refs()).toEqual([]);
  });
});
