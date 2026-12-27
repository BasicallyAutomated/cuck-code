/**
 * Accounts phase 5a (2026-12-01: a person who is not an admin gets only Sandbox on the machine the app runs on):
 * a session's `free` command mode (no sandbox: its commands run as this app's own user) is an admin's only. On the real
 * routes (SQLite):
 *
 *  - Bea (not an admin) setting `free` on her own session is refused 403 with the reason, before anything else in the
 *    same change lands (a title beside it stays as it was); `sandbox` and `sandbox-net` she may set.
 *  - The first person and a second admin set `free` as before.
 *  - A turn of hers runs a `free` session's commands in the default sandbox anyway (`commandModeFor`), whoever set it.
 */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { LightMyRequestResponse } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { CodeProject, CodeSession } from '../../../src/api/contract/index.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { addOrg, addPerson, personHeaders, personPrincipal } from '../../test/people.ts';
import { localPrincipal } from '../auth/local.ts';
import { commandModeFor, FREE_COMMANDS_REFUSED } from './limits.ts';

type Who = 'owner' | 'cy' | 'bea';

describe('Free commands are an admin’s only (accounts phase 5)', () => {
  let t: TestServer;
  let root: string;
  const people = {} as Record<Exclude<Who, 'owner'>, { readonly id: string; readonly org: string }>;

  const as = (who: Who, method: string, url: string, body?: unknown): Promise<LightMyRequestResponse> =>
    t.request(method, url, {
      ...(who === 'owner'
        ? { token: t.local.accessToken }
        : { headers: personHeaders(people[who].id, people[who].org) }),
      ...(body === undefined ? {} : { body }),
    });
  const sessionOf = async (who: Who): Promise<CodeSession> => {
    const project = await as(who, 'POST', '/v1/code/projects', { name: `${who}-free`, source: { kind: 'empty' } });
    expect(project.statusCode, project.body).toBe(200);
    const made = await as(who, 'POST', `/v1/code/projects/${project.json<CodeProject>().id}/sessions`, {
      toolHost: 'server',
      permissionMode: 'ask',
      title: `${who}'s`,
    });
    expect(made.statusCode, made.body).toBe(200);
    return made.json<CodeSession>();
  };

  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'cc-free-admins-'));
    t = await testServer({ PROJECTS_ROOT: root });
    for (const [who, admin] of [
      ['cy', true],
      ['bea', false],
    ] as const) {
      const org = await addOrg(t.handle.db, who, true);
      people[who] = {
        id: await addPerson(t.handle.db, { name: who, orgs: [{ orgId: org, role: 'owner' }], admin }),
        org,
      };
    }
  });
  afterAll(async () => {
    await t.close();
    await rm(root, { recursive: true, force: true });
  });

  it('Bea may not set free on her own session: 403 with the reason, and nothing in that change lands', async () => {
    const session = await sessionOf('bea');
    const refused = await as('bea', 'PATCH', `/v1/code/sessions/${session.id}`, { commands: 'free', title: 'renamed' });
    expect(refused.statusCode, refused.body).toBe(403);
    expect(refused.json<{ error: { code: string; message: string } }>().error).toMatchObject({
      code: 'forbidden',
      message: FREE_COMMANDS_REFUSED,
    });
    const read = await as('bea', 'GET', `/v1/code/sessions/${session.id}`);
    expect(read.json<CodeSession>()).toMatchObject({ commands: null, title: "bea's" });
    for (const mode of ['sandbox', 'sandbox-net'] as const) {
      const set = await as('bea', 'PATCH', `/v1/code/sessions/${session.id}`, { commands: mode });
      expect(set.statusCode, set.body).toBe(200);
      expect(set.json<CodeSession>().commands).toBe(mode);
    }
  });

  it('the first person and a second admin set free as before', async () => {
    for (const who of ['owner', 'cy'] as const) {
      const session = await sessionOf(who);
      const set = await as(who, 'PATCH', `/v1/code/sessions/${session.id}`, { commands: 'free' });
      expect(set.statusCode, set.body).toBe(200);
      expect(set.json<CodeSession>().commands).toBe('free');
    }
  });

  it('a turn of a person who is not an admin runs a free session in the default sandbox', async () => {
    const bea = await personPrincipal(t.handle.db, people.bea.id, t.now(), people.bea.org);
    const cy = await personPrincipal(t.handle.db, people.cy.id, t.now(), people.cy.org);
    expect(commandModeFor(bea, 'free')).toBe('sandbox-net');
    expect(commandModeFor(bea, 'sandbox')).toBe('sandbox');
    expect(commandModeFor(cy, 'free')).toBe('free');
    expect(commandModeFor(await localPrincipal(t.handle.db, t.now()), 'free')).toBe('free');
  });
});
