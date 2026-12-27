/**
 * No small cap on an upload by default (2026-12-10). A project zip of hundreds of MiB was refused at the upload's first step (512 MiB on that server,
 * 100 MiB by default). Now: 99 GiB by default, 0 = none, no organisation quota unless one is set; an import's budget
 * follows the same settings.
 */
import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { testServer, type TestServer } from '../../test/harness.ts';
import { DEFAULT_IMPORT_BUDGET, importBudgetOf } from '../imports/budget.ts';
import { uploadLimitsOf } from '../storage/upload-limits.ts';

const TOKEN = randomBytes(24).toString('hex');
const GIB = 1024 ** 3;

describe('upload and import caps with this server’s defaults', () => {
  let t: TestServer;
  beforeAll(async () => {
    t = await testServer({ LOCAL_TOKEN: TOKEN });
  });
  afterAll(async () => t.close());

  const create = (sizeBytes: number) =>
    t.request('POST', '/v1/uploads', {
      token: TOKEN,
      body: { name: 'project.zip', mimeType: 'application/zip', sizeBytes },
    });

  it('defaults to 99 GiB per file and no organisation quota', () => {
    expect(t.built.services.config.UPLOAD_MAX_BYTES).toBe(99 * GIB);
    expect(t.built.services.config.STORAGE_QUOTA_BYTES).toBe(0);
  });

  it('accepts a project zip of 20 GiB, refuses one of 120 GiB, saying why', async () => {
    const big = await create(20 * GIB);
    expect(big.statusCode).toBe(200);
    await t.request('DELETE', `/v1/uploads/${big.json<{ uploadId: string }>().uploadId}`, { token: TOKEN });
    const over = await create(120 * GIB);
    const error = over.json<{ error: { code: string; message: string } }>().error;
    expect(error.code).toBe('validation');
    // The person reads why, in sizes, and what raises it (owner).
    expect(error.message).toBe(
      'project.zip is 120 GiB; this server accepts files up to 99 GiB. An admin can raise it in Settings › Projects & data › Uploads and imports.',
    );
  });

  it('gives an import the configured budget, 0 meaning none', async () => {
    const limits = await uploadLimitsOf(t.built.services);
    expect(importBudgetOf(limits)).toEqual({ maxFiles: 2_000_000, maxBytes: 99 * GIB, deadlineSeconds: 86_400 });
    const none = importBudgetOf({ ...limits, importMaxBytes: 0, importMaxFiles: 0 });
    expect(none.maxBytes).toBe(Number.MAX_SAFE_INTEGER);
    expect(none.maxFiles).toBe(Number.MAX_SAFE_INTEGER);
    expect(DEFAULT_IMPORT_BUDGET.maxBytes).toBeLessThan(importBudgetOf(limits).maxBytes);
  });
});
