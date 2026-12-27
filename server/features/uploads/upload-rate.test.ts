/**
 * A big upload is not refused by the app's request limit (2026-12-11). Every 5 MiB chunk is a request; a large project sent ~20 a second and the global limit
 * (600 a minute per client) answered 429 from chunk ~600 on, so the upload failed (and the person's own page with it).
 * Upload chunks and their completion now count in a bucket of their own, far above the global one; everything else
 * still counts against the global limit.
 */
import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { testServer, type TestServer } from '../../test/harness.ts';

const TOKEN = randomBytes(24).toString('hex');
const CHUNK = 65_536;
const CHUNKS = 12;

describe('a big upload and the request limit', () => {
  let t: TestServer;
  beforeAll(async () => {
    // A global limit far below the upload's chunk count, as 600 a minute is below a big project's.
    t = await testServer({ LOCAL_TOKEN: TOKEN, UPLOAD_CHUNK_BYTES: String(CHUNK), RATE_LIMIT_PER_MINUTE: '8' });
  });
  afterAll(async () => t.close());

  it('sends every chunk and completes, though it is more requests than the global limit', async () => {
    const created = await t.request('POST', '/v1/uploads', {
      token: TOKEN,
      body: { name: 'project.zip', mimeType: 'application/zip', sizeBytes: CHUNK * CHUNKS },
    });
    expect(created.statusCode).toBe(200);
    const { uploadId } = created.json<{ uploadId: string }>();
    const bytes = new Uint8Array(CHUNK).fill(7);
    for (let index = 0; index < CHUNKS; index += 1) {
      const sent = await t.request('PUT', `/v1/uploads/${uploadId}/chunks/${String(index)}`, {
        token: TOKEN,
        body: bytes,
      });
      expect(sent.statusCode, `chunk ${String(index)}`).toBe(204);
    }
    const done = await t.request('POST', `/v1/uploads/${uploadId}/complete`, { token: TOKEN });
    expect(done.statusCode).toBe(200);
  });

  it('still limits everything else (the global limit holds)', async () => {
    const answers: number[] = [];
    for (let i = 0; i < 12; i += 1) answers.push((await t.request('GET', '/v1/settings', { token: TOKEN })).statusCode);
    expect(answers).toContain(429);
  });
});
