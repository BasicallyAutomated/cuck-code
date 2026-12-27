/**
 * The upload and import limits a server admin sets in the app (2026-12-10; ./upload-limits.ts). Set in Settings,
 * they apply at once to the next upload and import, with no restart; set back, the server's default holds again; only
 * an admin of this app may change them.
 */
import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { UploadLimits } from '../../../src/api/contract/index.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { addPerson, personPrincipal } from '../../test/people.ts';
import { LOCAL_ORG_ID } from '../auth/local.ts';
import { DEFAULT_IMPORT_BUDGET, withConfiguredBudget } from '../imports/budget.ts';
import { DEFAULT_ZIP_LIMITS } from '../imports/zip.ts';
import { saveUploadLimits } from './upload-limits.ts';

const TOKEN = randomBytes(24).toString('hex');
const GIB = 1024 ** 3;

describe('upload and import limits set in the app', () => {
  let t: TestServer;
  beforeAll(async () => {
    t = await testServer({ LOCAL_TOKEN: TOKEN });
  });
  afterAll(async () => t.close());

  const limits = () => t.request('GET', '/v1/server/upload-limits', { token: TOKEN });
  const set = (body: Record<string, number | null>) =>
    t.request('PATCH', '/v1/server/upload-limits', { token: TOKEN, body });
  const create = (sizeBytes: number) =>
    t.request('POST', '/v1/uploads', {
      token: TOKEN,
      body: { name: 'project.zip', mimeType: 'application/zip', sizeBytes },
    });

  it('shows the defaults to an admin, who may change them', async () => {
    const shown = (await limits()).json<UploadLimits>();
    expect(shown.canEdit).toBe(true);
    expect(shown.set).toEqual({});
    expect(shown.effective).toEqual(shown.defaults);
    expect(shown.effective.uploadMaxBytes).toBe(99 * GIB);
  });

  it('applies a new upload limit at once, and back to the default when cleared', async () => {
    const saved = await set({ uploadMaxBytes: 2 * GIB });
    expect(saved.statusCode).toBe(200);
    expect(saved.json<UploadLimits>().effective.uploadMaxBytes).toBe(2 * GIB);
    const refused = await create(3 * GIB);
    expect(refused.json<{ error: { message: string } }>().error.message).toBe(
      'project.zip is 3 GiB; this server accepts files up to 2 GiB. An admin can raise it in Settings › Projects & data › Uploads and imports.',
    );
    // No limit at all.
    await set({ uploadMaxBytes: 0 });
    const huge = await create(500 * GIB);
    expect(huge.statusCode).toBe(200);
    await t.request('DELETE', `/v1/uploads/${huge.json<{ uploadId: string }>().uploadId}`, { token: TOKEN });
    // Back to the server's default.
    const cleared = (await set({ uploadMaxBytes: null })).json<UploadLimits>();
    expect(cleared.set).toEqual({});
    expect(cleared.effective.uploadMaxBytes).toBe(99 * GIB);
  });

  it('gives the next import the limits set', async () => {
    await set({ importMaxBytes: 5 * GIB, importMaxFiles: 1000, importDeadlineSeconds: 7200 });
    const deps = await withConfiguredBudget(t.built.services, {
      budget: DEFAULT_IMPORT_BUDGET,
      zipLimits: DEFAULT_ZIP_LIMITS,
    });
    expect(deps.budget).toEqual({ maxBytes: 5 * GIB, maxFiles: 1000, deadlineSeconds: 7200 });
    expect(deps.zipLimits.maxBytes).toBe(5 * GIB);
    await set({ importMaxBytes: null, importMaxFiles: null, importDeadlineSeconds: null });
  });

  it('refuses someone who is not an admin of this app', async () => {
    const member = await addPerson(t.handle.db, { name: 'Bea', orgs: [{ orgId: LOCAL_ORG_ID, role: 'owner' }] });
    const principal = await personPrincipal(t.handle.db, member, t.now(), LOCAL_ORG_ID);
    await expect(saveUploadLimits(t.built.services, principal, { uploadMaxBytes: 1 })).rejects.toMatchObject({
      code: 'forbidden',
    });
  });
});
