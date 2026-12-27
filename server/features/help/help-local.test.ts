/**
 * Help in LOCAL mode (SQLite, one person, L.7): articles and release notes from the repository's own files, and the
 * feedback inbox (stored with its screenshots, which must be the person's own finished uploads, and limited to
 * twenty an hour). The parsing of a folder of articles is ./help.test.ts's (it does not touch the database); the
 * second-person and row-level security parts are the old hosted build's.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import type { LightMyRequestResponse } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FeedbackReceipt, HelpArticleDocument, HelpIndex } from '../../../src/api/contract/index.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { LOCAL_ORG_ID, LOCAL_USER_ID } from '../auth/local.ts';
import { attachmentIdsOf, helpDb } from './repo.ts';

const TOKEN = randomBytes(24).toString('hex');

describe('help (local mode, sqlite)', () => {
  let t: TestServer;
  beforeAll(async () => {
    t = await testServer({ LOCAL_TOKEN: TOKEN });
  });
  afterAll(async () => t.close());

  const call = (method: string, url: string, body?: unknown) =>
    t.request(method, url, { token: TOKEN, ...(body === undefined ? {} : { body }) });
  const ok = (response: LightMyRequestResponse): LightMyRequestResponse => {
    expect(response.statusCode, response.body).toBe(200);
    return response;
  };
  const code = (response: LightMyRequestResponse) => response.json<{ error: { code: string } }>().error.code;
  const feedback = (body: Record<string, unknown> = {}) =>
    call('POST', '/v1/feedback', {
      category: 'idea',
      message: 'Please add a dark mode scheduler.',
      attachmentIds: [],
      diagnostics: null,
      ...body,
    });
  const stored = (id: string) =>
    helpDb(t.handle.db).selectFrom('feedback').selectAll().where('id', '=', id).executeTakeFirstOrThrow();

  it('serves the repository’s articles and release notes', async () => {
    const articles = ok(await call('GET', '/v1/help/articles?locale=en')).json<HelpIndex>().articles;
    expect(articles.map((entry) => entry.id)).toContain('getting-started');
    const one = ok(await call('GET', '/v1/help/articles/getting-started?locale=en')).json<HelpArticleDocument>();
    expect(one.body).not.toContain('{appName}');
    ok(await call('GET', '/v1/changelog?locale=en'));
    expect((await t.request('GET', '/v1/help/articles?locale=en')).statusCode).toBe(401);
  });

  it('stores feedback with its diagnostics, and answers a receipt', async () => {
    const diagnostics = {
      appVersion: '1.2.0',
      platform: 'web',
      os: 'linux',
      locale: 'en',
      route: null,
      recentErrors: [],
    };
    const receipt = ok(
      await feedback({ category: 'bug', message: '  It broke when I saved.  ', diagnostics }),
    ).json<FeedbackReceipt>();
    const row = await stored(receipt.id);
    expect(row).toMatchObject({ user_id: LOCAL_USER_ID, org_id: LOCAL_ORG_ID, message: 'It broke when I saved.' });
    expect(row.diagnostics).toEqual(diagnostics);
    expect(attachmentIdsOf(row.attachment_ids)).toEqual([]);
    expect(code(await feedback({ message: '   ' }))).toBe('validation');
  });

  it('takes the person’s own uploads as screenshots, and nothing else', async () => {
    const bytes = new TextEncoder().encode('png');
    const session = (
      await call('POST', '/v1/uploads', { name: 's.png', mimeType: 'image/png', sizeBytes: bytes.length })
    ).json<{ uploadId: string }>();
    await t.request('PUT', `/v1/uploads/${session.uploadId}/chunks/0`, { token: TOKEN, body: bytes });
    const mine = ok(await call('POST', `/v1/uploads/${session.uploadId}/complete`)).json<{ id: string }>().id;
    const receipt = ok(await feedback({ attachmentIds: [mine, mine] })).json<FeedbackReceipt>();
    expect(attachmentIdsOf((await stored(receipt.id)).attachment_ids)).toEqual([mine]);
    expect(code(await feedback({ attachmentIds: [mine, randomUUID()] }))).toBe('not_found');
    expect(code(await feedback({ attachmentIds: ['not-an-id'] }))).toBe('not_found');
  });

  it('limits feedback to twenty an hour', async () => {
    // A server of its own: the count is the person's, and the tests above sent some.
    const fresh = await testServer({ LOCAL_TOKEN: TOKEN });
    try {
      let sent = 0;
      let refused: LightMyRequestResponse | undefined;
      for (let i = 0; i < 25 && refused === undefined; i += 1) {
        const response = await fresh.request('POST', '/v1/feedback', {
          token: TOKEN,
          body: { category: 'idea', message: `note ${String(i)}`, attachmentIds: [], diagnostics: null },
        });
        if (response.statusCode === 200) sent += 1;
        else refused = response;
      }
      expect(sent).toBe(20);
      expect(refused === undefined ? 'never refused' : code(refused)).toBe('rate_limited');
    } finally {
      await fresh.close();
    }
  });
});
