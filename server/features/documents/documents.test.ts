/**
 * The canvas's documents on the engine (src/api/contract/documents.ts; issue engine-documents-assistants): the chat
 * canvas opens a reply's `document` card, saves under optimistic concurrency and steps through every version, so the
 * engine serves those routes for the one person, keeping each document its owner's (owner-scoped like sessions: a row
 * of anyone else answers `not_found`).
 *
 * Failed before: every route answered 404 "No route" (the documents module left with the hosted build, d57a18066), so
 * an imported card could not open and the canvas worked only in the mock build.
 */
import type { LightMyRequestResponse } from 'fastify';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { DocumentList, DocumentVersionList, MarkdownDocument } from '../../../src/api/contract/index.ts';
import { LOCAL_ORG_ID } from '../../core/auth/principal.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { documentsDb } from './repo.ts';

interface Envelope {
  error: { code: string };
}

describe('documents (local mode, sqlite)', () => {
  let t: TestServer;
  const send = (method: string, url: string, body?: unknown) =>
    t.request(method, url, { token: t.local.accessToken, ...(body === undefined ? {} : { body }) });
  const code = (response: LightMyRequestResponse) => response.json<Envelope>().error.code;
  const ok = (response: LightMyRequestResponse): LightMyRequestResponse => {
    expect(response.statusCode, response.body).toBe(200);
    return response;
  };
  const create = async (body: Record<string, unknown>) =>
    ok(await send('POST', '/v1/documents', { title: '', body: '', ...body })).json<MarkdownDocument>();
  const list = async (query = '') => ok(await send('GET', `/v1/documents${query}`)).json<DocumentList>().items;

  beforeAll(async () => {
    t = await testServer();
  });
  afterAll(async () => t.close());

  it('creates, reads, searches and orders the person’s documents', async () => {
    const spec = await create({ title: 'Search spec', body: '# Search\n\nRank by **recency**.' });
    expect(spec).toMatchObject({ title: 'Search spec', body: '# Search\n\nRank by **recency**.', version: 1 });
    expect(spec).not.toHaveProperty('kind');
    expect(ok(await send('GET', `/v1/documents/${spec.id}`)).json<MarkdownDocument>()).toEqual(spec);
    t.advance(1_000);
    const notes = await create({ title: 'Alpha notes', body: 'Nothing about ranking here.' });

    expect((await list()).map((d) => d.id)).toEqual([notes.id, spec.id]);
    expect((await list())[1]).toMatchObject({ excerpt: 'Search Rank by recency.' });
    expect((await list('?sort=title')).map((d) => d.title)).toEqual(['Alpha notes', 'Search spec']);
    expect((await list('?q=RECENCY')).map((d) => d.id)).toEqual([spec.id]);
    expect(await list('?q=nowhere')).toEqual([]);
    expect(code(await send('GET', '/v1/documents/not-a-document'))).toBe('not_found');
  });

  it('saves from the current version only, and keeps every version', async () => {
    const doc = await create({ title: 'Draft', body: 'one' });
    const saved = ok(
      await send('PATCH', `/v1/documents/${doc.id}`, { body: 'two', version: 1 }),
    ).json<MarkdownDocument>();
    expect(saved).toMatchObject({ title: 'Draft', body: 'two', version: 2 });
    // A second tab still on version 1: conflict, nothing changes.
    const stale = await send('PATCH', `/v1/documents/${doc.id}`, { body: 'other', version: 1 });
    expect(stale.statusCode).toBe(409);
    expect(code(stale)).toBe('conflict');
    expect(ok(await send('GET', `/v1/documents/${doc.id}`)).json<MarkdownDocument>().body).toBe('two');
    // A save that changes nothing is not a version.
    const same = ok(
      await send('PATCH', `/v1/documents/${doc.id}`, { body: 'two', version: 2 }),
    ).json<MarkdownDocument>();
    expect(same.version).toBe(2);
    ok(await send('PATCH', `/v1/documents/${doc.id}`, { title: 'Final', version: 2 }));

    const versions = ok(await send('GET', `/v1/documents/${doc.id}/versions`)).json<DocumentVersionList>();
    expect(versions.documentId).toBe(doc.id);
    expect(versions.items.map((v) => [v.version, v.author])).toEqual([
      [1, 'user'],
      [2, 'user'],
      [3, 'user'],
    ]);
    const first = ok(await send('GET', `/v1/documents/${doc.id}/versions/1`)).json<MarkdownDocument>();
    expect(first).toMatchObject({ id: doc.id, title: 'Draft', body: 'one', version: 1 });
    expect(code(await send('GET', `/v1/documents/${doc.id}/versions/9`))).toBe('not_found');
    expect(code(await send('GET', `/v1/documents/${doc.id}/versions/latest`))).toBe('not_found');

    expect(ok(await send('DELETE', `/v1/documents/${doc.id}`)).json()).toEqual({ id: doc.id });
    expect(code(await send('GET', `/v1/documents/${doc.id}`))).toBe('not_found');
    expect(code(await send('GET', `/v1/documents/${doc.id}/versions/1`))).toBe('not_found');
  });

  it('keeps a document its owner’s: another person’s row answers not_found and is never listed', async () => {
    const otherUser = randomUUID();
    const otherDoc = randomUUID();
    await t.built.services.db
      .insertInto('users' as never)
      .values({ id: otherUser, email: 'x@localhost', email_normalized: 'x@localhost', display_name: 'X' })
      .execute();
    const now = t.now();
    await documentsDb(t.built.services.db)
      .insertInto('documents')
      .values({
        id: otherDoc,
        org_id: LOCAL_ORG_ID,
        owner_id: otherUser,
        kind: 'markdown',
        title: 'Not yours',
        body: 'secret',
        sheet: null,
        excerpt: 'secret',
        search_text: 'not yours\nsecret',
        version: 1,
        created_at: now,
        updated_at: now,
      })
      .execute();
    expect((await list()).some((d) => d.id === otherDoc)).toBe(false);
    expect(code(await send('GET', `/v1/documents/${otherDoc}`))).toBe('not_found');
    expect(code(await send('PATCH', `/v1/documents/${otherDoc}`, { title: 'x', version: 1 }))).toBe('not_found');
    expect(code(await send('GET', `/v1/documents/${otherDoc}/versions`))).toBe('not_found');
    expect(code(await send('DELETE', `/v1/documents/${otherDoc}`))).toBe('not_found');
  });

  it('stores a spreadsheet as sent and refuses sheet content on a text document', async () => {
    const blank = await create({ title: 'Empty sheet', kind: 'sheet' });
    expect(blank.kind).toBe('sheet');
    expect(blank.sheet?.sheets.map((s) => s.name)).toEqual(['Sheet 1']);
    const markdown = await create({ title: 'Text', body: 'hello' });
    const refused = await send('PATCH', `/v1/documents/${markdown.id}`, { sheet: blank.sheet, version: 1 });
    expect(code(refused)).toBe('validation');
  });
});
