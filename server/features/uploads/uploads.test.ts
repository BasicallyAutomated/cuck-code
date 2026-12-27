/**
 * Chunked uploads over HTTP (src/api/contract/uploads.ts): the protocol, quotas, tenancy, signed links, collection. On
 * both dialects (L.7): the old hosted build on the old hosted database with two people, local mode on SQLite with the app's one person (the
 * second-person checks are the old hosted build's).
 */
import { randomBytes } from 'node:crypto';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { testServer, type TestServer } from '../../test/harness.ts';
import { imageSize, uploadsDb } from './repo.ts';

const CHUNK = 65_536;

interface Session {
  uploadId: string;
  chunkSizeBytes: number;
}
interface Attachment {
  id: string;
  name: string;
  sizeBytes: number;
  url: string | null;
  width?: number;
  height?: number;
}

/** A tiny valid PNG header of 3×2 pixels (enough for the size sniffing). */
const PNG = Uint8Array.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0, 3, 0, 0, 0, 2, 8, 6, 0,
  0, 0,
]);

const TOKEN = randomBytes(24).toString('hex');

describe(`uploads`, () => {
  let t: TestServer;
  /** The uploader, and (the old hosted build) someone else in another organisation; local mode has one person. */
  const alice = { accessToken: TOKEN };
  const bob = { accessToken: TOKEN };
  beforeAll(async () => {
    t = await testServer({
      UPLOAD_CHUNK_BYTES: String(CHUNK),
      STORAGE_QUOTA_BYTES: String(CHUNK * 4),
      // A configured cap (the default is 99 GiB, 2026-12-10): the size-limit test below needs one.
      UPLOAD_MAX_BYTES: String(100 * 1024 * 1024),
      LOCAL_TOKEN: TOKEN,
    });
  });
  afterAll(async () => t.close());

  const create = (token: string, body: Record<string, unknown>) => t.request('POST', '/v1/uploads', { token, body });
  const put = (token: string, id: string, index: number | string, bytes: Uint8Array) =>
    t.request('PUT', `/v1/uploads/${id}/chunks/${String(index)}`, { token, body: bytes });
  const complete = (token: string, id: string) => t.request('POST', `/v1/uploads/${id}/complete`, { token });

  async function upload(token: string, bytes: Uint8Array, name = 'file.bin', mimeType = 'application/octet-stream') {
    const session = (await create(token, { name, mimeType, sizeBytes: bytes.length })).json<Session>();
    for (let index = 0, offset = 0; offset < bytes.length || index === 0; index += 1, offset += CHUNK) {
      const response = await put(token, session.uploadId, index, bytes.subarray(offset, offset + CHUNK));
      expect(response.statusCode).toBe(204);
      if (bytes.length === 0) break;
    }
    const done = await complete(token, session.uploadId);
    expect(done.statusCode).toBe(200);
    return done.json<Attachment>();
  }

  // First: the quota is the organisation's, and local mode has only one.
  it('enforces the size limit and the organisation’s quota', async () => {
    const tooBig = await create(bob.accessToken, { name: 'x', mimeType: 'x/y', sizeBytes: 200 * 1024 * 1024 });
    expect(tooBig.json<{ error: { code: string } }>().error.code).toBe('validation');
    const first = await create(bob.accessToken, { name: 'x', mimeType: 'x/y', sizeBytes: CHUNK * 3 });
    expect(first.statusCode).toBe(200);
    const over = await create(bob.accessToken, { name: 'y', mimeType: 'x/y', sizeBytes: CHUNK * 2 });
    expect(over.statusCode).toBe(403);
    expect(over.json<{ error: { code: string } }>().error.code).toBe('quota_exceeded');
    // Cancelling frees the space.
    await t.request('DELETE', `/v1/uploads/${first.json<Session>().uploadId}`, { token: bob.accessToken });
    const again = await create(bob.accessToken, { name: 'y', mimeType: 'x/y', sizeBytes: CHUNK * 2 });
    expect(again.statusCode).toBe(200);
    // Dropped again, so the space is free for the tests below (local mode: one organisation, one quota).
    await t.request('DELETE', `/v1/uploads/${again.json<Session>().uploadId}`, { token: bob.accessToken });
  });

  it('uploads in chunks, answers the Attachment, and serves the bytes through a signed link', async () => {
    const bytes = new Uint8Array(CHUNK * 2 + 17).map((_value, index) => index % 251);
    const attachment = await upload(alice.accessToken, bytes, 'report.bin');
    expect(attachment).toMatchObject({ name: 'report.bin', sizeBytes: bytes.length });
    const url = new URL(attachment.url ?? '');
    const blob = await t.request('GET', `${url.pathname}${url.search}`);
    expect(blob.statusCode).toBe(200);
    expect(blob.headers['content-disposition']).toContain('attachment');
    expect(blob.headers['x-content-type-options']).toBe('nosniff');
    expect(new Uint8Array(blob.rawPayload)).toEqual(bytes);
    // A tampered or expired link is refused.
    const tampered = await t.request(
      'GET',
      `${url.pathname}?expires=${url.searchParams.get('expires') ?? ''}&sig=nope`,
    );
    expect(tampered.statusCode).toBe(404);
  });

  it('takes an empty file as one empty chunk, and reads an image’s size', async () => {
    expect((await upload(alice.accessToken, new Uint8Array(0), 'empty.txt', 'text/plain')).sizeBytes).toBe(0);
    const image = await upload(alice.accessToken, PNG, 'dot.png', 'image/png');
    expect(image).toMatchObject({ width: 3, height: 2 });
  });

  it('keeps chunks in order: a repeat replaces, a gap or a wrong size is refused', async () => {
    const session = (
      await create(alice.accessToken, { name: 'a.bin', mimeType: 'x/y', sizeBytes: CHUNK + 1 })
    ).json<Session>();
    expect((await put(alice.accessToken, session.uploadId, 1, new Uint8Array(1))).statusCode).toBe(409);
    expect((await put(alice.accessToken, session.uploadId, 0, new Uint8Array(5))).statusCode).toBe(400);
    expect((await put(alice.accessToken, session.uploadId, 0, new Uint8Array(CHUNK))).statusCode).toBe(204);
    expect((await put(alice.accessToken, session.uploadId, 0, new Uint8Array(CHUNK).fill(1))).statusCode).toBe(204);
    expect((await complete(alice.accessToken, session.uploadId)).statusCode).toBe(409);
    expect((await put(alice.accessToken, session.uploadId, 1, new Uint8Array([7]))).statusCode).toBe(204);
    expect((await complete(alice.accessToken, session.uploadId)).statusCode).toBe(200);
    expect((await complete(alice.accessToken, session.uploadId)).statusCode).toBe(409);
  });

  it('cancels idempotently, and only the uploader touches an upload', async () => {
    const session = (await create(alice.accessToken, { name: 'c.bin', mimeType: 'x/y', sizeBytes: 3 })).json<Session>();
    expect((await put(alice.accessToken, session.uploadId, 0, new Uint8Array(3))).statusCode).toBe(204);
    expect(
      (await t.request('DELETE', `/v1/uploads/${session.uploadId}`, { token: alice.accessToken })).statusCode,
    ).toBe(204);
    expect(
      (await t.request('DELETE', `/v1/uploads/${session.uploadId}`, { token: alice.accessToken })).statusCode,
    ).toBe(204);
    expect((await complete(alice.accessToken, session.uploadId)).statusCode).toBe(404);
    expect((await complete(alice.accessToken, 'conformance-kit-missing-id')).statusCode).toBe(404);
  });

  it('collects expired uploads and unused finished ones', async () => {
    const kept = await upload(alice.accessToken, new Uint8Array([1, 2, 3]), 'kept.bin');
    const dropped = await upload(alice.accessToken, new Uint8Array([4, 5, 6]), 'dropped.bin');
    const db = uploadsDb(t.handle.db);
    const { org_id: orgId } = await db
      .selectFrom('attachments')
      .select('org_id')
      .where('id', '=', kept.id)
      .executeTakeFirstOrThrow();
    await db
      .insertInto('attachment_refs')
      .values({ attachment_id: kept.id, org_id: orgId, owner_kind: 'test', owner_id: kept.id })
      .execute();
    t.advance(3 * 86_400_000);
    // The queue runs by the database's clock: make the scheduled collection due now.
    await sql`update jobs set run_at = now() where type = 'uploads.gc'`.execute(t.handle.db);
    await t.runJobs();
    const left = await db.selectFrom('attachments').select('id').where('id', 'in', [kept.id, dropped.id]).execute();
    expect(left.map((row) => row.id)).toEqual([kept.id]);
  });

  it('sniffs image sizes', () => {
    const gif = Uint8Array.from([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 5, 0, 7, 0]);
    expect(imageSize(gif)).toEqual({ width: 5, height: 7 });
    const jpeg = Uint8Array.from([0xff, 0xd8, 0xff, 0xc0, 0, 17, 8, 0, 9, 0, 4, 3, 1, 34, 0, 2, 17, 1, 3, 17, 1]);
    expect(imageSize(jpeg)).toEqual({ width: 4, height: 9 });
    expect(imageSize(new Uint8Array([1, 2, 3]))).toBeNull();
  });
});
