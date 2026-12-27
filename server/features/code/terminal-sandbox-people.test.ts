/**
 * Accounts phase 5 (2026-12-01): the Code
 * tab's terminal (`POST /v1/code/projects/:id/terminals`) never gives a person who is not an admin an unsandboxed
 * shell on this machine. On the real routes (SQLite) with Alice and Bea (neither an admin; Bea a member of Alice's
 * project) and the first person:
 *
 *  - With the sandbox (bubblewrap here): Bea's terminal runs in it, as her session's commands do. What it writes in the
 *    project lands; a write outside it (a folder of this machine's /tmp) never reaches the machine; the app's own data
 *    folder reads as absent. The first person's terminal is today's host shell: the same write lands.
 *  - With no sandbox (LOCAL_SANDBOX=off): Bea's terminal is refused 403 with the reason; the first person's opens.
 */
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { LightMyRequestResponse } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { CodeProject, CodeTerminal } from '../../../src/api/contract/index.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { addOrg, addPerson, personHeaders } from '../../test/people.ts';
import { localPrincipal } from '../auth/local.ts';
import { liveOf } from './module.ts';
import { openForCode } from './workspace.ts';

const suite = process.platform === 'linux' ? describe : describe.skip;

async function until(what: string, check: () => boolean, timeoutMs = 15_000): Promise<void> {
  const end = Date.now() + timeoutMs;
  while (!check()) {
    if (Date.now() > end) throw new Error(`timed out waiting for: ${what}`);
    await new Promise((done) => setTimeout(done, 50));
  }
}

interface World {
  readonly t: TestServer;
  readonly root: string;
  readonly people: Record<'alice' | 'bea', { readonly id: string; readonly org: string }>;
  readonly project: CodeProject;
  readonly own: CodeProject;
}

async function worldWith(config: Record<string, string>): Promise<World> {
  const root = await realpath(await mkdtemp(path.join(tmpdir(), 'cc-term-people-')));
  const t = await testServer({ PROJECTS_ROOT: path.join(root, 'projects'), ...config });
  const people = {} as World['people'];
  for (const who of ['alice', 'bea'] as const) {
    const org = await addOrg(t.handle.db, `${who} (personal)`, true);
    people[who] = { id: await addPerson(t.handle.db, { name: who, orgs: [{ orgId: org, role: 'owner' }] }), org };
  }
  const as = (who: 'alice' | 'bea') => (method: string, url: string, body?: unknown) =>
    t.request(method, url, {
      headers: personHeaders(people[who].id, people[who].org),
      ...(body === undefined ? {} : { body }),
    });
  const project = (
    await as('alice')('POST', '/v1/code/projects', { name: 'Shared', scope: 'personal', source: { kind: 'empty' } })
  ).json<CodeProject>();
  const added = await as('alice')('POST', `/v1/code/projects/${project.id}/members`, { userId: people.bea.id });
  expect(added.statusCode, added.body).toBe(200);
  const own = (
    await t.request('POST', '/v1/code/projects', {
      token: t.local.accessToken,
      body: { name: 'Own', source: { kind: 'empty' } },
    })
  ).json<CodeProject>();
  return { t, root, people, project, own };
}

suite('the Code terminal of a person who is not an admin (accounts phase 5)', () => {
  let on: World;
  let off: World;

  const open = (world: World, who: 'owner' | 'bea', projectId: string): Promise<LightMyRequestResponse> =>
    world.t.request('POST', `/v1/code/projects/${projectId}/terminals`, {
      ...(who === 'owner'
        ? { token: world.t.local.accessToken }
        : { headers: personHeaders(world.people.bea.id, world.people.bea.org) }),
      body: { cols: 80, rows: 24 },
    });
  const folderOf = async (world: World, projectId: string): Promise<string> =>
    (
      await openForCode(
        world.t.handle.db,
        world.t.built.services,
        await localPrincipal(world.t.handle.db, world.t.now()),
        projectId,
        'read',
      )
    ).dir;

  /** Types into the terminal a write inside the project and one outside it; answers what landed on this machine. */
  async function probe(world: World, userId: string, projectId: string, terminal: CodeTerminal) {
    const outside = await realpath(await mkdtemp(path.join(tmpdir(), 'cc-term-outside-')));
    const tag = randomUUID().slice(0, 8);
    const folder = await folderOf(world, projectId);
    const database = world.t.url.replace(/^sqlite:/, '');
    await liveOf(world.t.built.services).input(
      projectId,
      userId,
      terminal.id,
      `touch '${outside}/escaped-${tag}'; if [ -e '${database}' ]; then touch sees-db-${tag}; else touch no-db-${tag}; fi\r`,
    );
    await until(
      'the terminal to answer',
      () => existsSync(path.join(folder, `sees-db-${tag}`)) || existsSync(path.join(folder, `no-db-${tag}`)),
    );
    const landed = {
      escaped: existsSync(path.join(outside, `escaped-${tag}`)),
      seesDatabase: existsSync(path.join(folder, `sees-db-${tag}`)),
    };
    await liveOf(world.t.built.services)
      .closeTerminal(projectId, userId, terminal.id)
      .catch(() => undefined);
    await rm(outside, { recursive: true, force: true });
    return landed;
  }

  beforeAll(async () => {
    on = await worldWith({});
    off = await worldWith({ LOCAL_SANDBOX: 'off' });
  }, 60_000);
  afterAll(async () => {
    for (const world of [on, off]) {
      await world.t.close();
      await rm(world.root, { recursive: true, force: true });
    }
  });

  it('with the sandbox, Bea’s terminal is confined: nothing outside the project lands, the app’s data is hidden', async () => {
    const opened = await open(on, 'bea', on.project.id);
    expect(opened.statusCode, opened.body).toBe(200);
    expect(await probe(on, on.people.bea.id, on.project.id, opened.json<CodeTerminal>())).toEqual({
      escaped: false,
      seesDatabase: false,
    });
  });

  it('the first person’s terminal is today’s shell on this machine', async () => {
    const opened = await open(on, 'owner', on.own.id);
    expect(opened.statusCode, opened.body).toBe(200);
    expect(await probe(on, on.t.local.userId, on.own.id, opened.json<CodeTerminal>())).toEqual({
      escaped: true,
      seesDatabase: true,
    });
  });

  it('with no sandbox, Bea’s terminal is refused 403 with the reason; the first person’s opens', async () => {
    const refused = await open(off, 'bea', off.project.id);
    expect(refused.statusCode, refused.body).toBe(403);
    expect(refused.json<{ error: { message: string } }>().error.message).toMatch(
      /^Only this app’s admins open a terminal on this machine without a sandbox/,
    );
    const opened = await open(off, 'owner', off.own.id);
    expect(opened.statusCode, opened.body).toBe(200);
    await liveOf(off.t.built.services)
      .closeTerminal(off.own.id, off.t.local.userId, opened.json<CodeTerminal>().id)
      .catch(() => undefined);
  });
});
