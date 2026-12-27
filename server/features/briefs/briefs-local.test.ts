/**
 * The morning brief in LOCAL mode (L.6; SQLite, per app, in-app notification only): the preferences save, the brief
 * is made once per local day however often it is asked for, its cost is the ledger's own sum, and the app's person
 * is told in the notification center. The old hosted build's checks and mutants are ../attention/verify-attention.test.ts's.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AppNotification, BriefPreferences, BriefView, CursorPage } from '../../../src/api/contract/index.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { LOCAL_ORG_ID, LOCAL_USER_ID } from '../auth/local.ts';
import { LOCAL_MODULES } from '../index.ts';
import { makeBriefFor } from './service.ts';

const TOKEN = randomBytes(24).toString('hex');

describe('the morning brief (local mode, sqlite)', () => {
  let t: TestServer;
  let root: string;

  const call = async <T>(method: string, url: string, body?: unknown) => {
    const response = await t.request(method, url, { token: TOKEN, ...(body === undefined ? {} : { body }) });
    if (response.statusCode !== 200)
      throw new Error(`${method} ${url}: ${String(response.statusCode)} ${response.body}`);
    return response.json<T>();
  };

  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'cc-briefs-local-'));
    t = await testServer({ LOCAL_TOKEN: TOKEN, PROJECTS_ROOT: root }, LOCAL_MODULES);
  });
  afterAll(async () => {
    await t.close();
    await rm(root, { recursive: true, force: true });
  });

  it('is made once per day, counts the ledger, and is told in the app', async () => {
    const now = t.now();
    const saved = await call<BriefPreferences>('PUT', '/v1/brief/preferences', {
      enabled: true,
      hour: now.getUTCHours(),
      timeZone: 'UTC',
    });
    expect(saved.hour).toBe(now.getUTCHours());
    await sql`insert into ai_ledger (id, org_id, user_id, model_id, outcome, cost_usd, created_at)
      values (${randomUUID()}, ${LOCAL_ORG_ID}, ${LOCAL_USER_ID}, ${'openai/gpt-5-mini'}, ${'ok'}, ${0.25},
        ${new Date(now.getTime() - 3_600_000)})`.execute(t.handle.db);
    expect(await makeBriefFor(t.built.services, LOCAL_USER_ID, now)).toBe(true);
    expect(await makeBriefFor(t.built.services, LOCAL_USER_ID, now), 'once per day').toBe(false);
    const brief = await call<BriefView>('GET', '/v1/brief');
    expect(brief.brief).not.toBeNull();
    expect(brief.brief?.cost.usd).toBe(0.25);
    const notes = await call<CursorPage<AppNotification>>('GET', '/v1/notifications?limit=20');
    expect(notes.data.filter((note) => note.title === 'Your morning brief').length).toBe(1);
  });
});
