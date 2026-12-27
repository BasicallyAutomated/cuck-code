/**
 * Accounts phase 5 (2026-12-01): a live
 * preview's dev server on this machine (local mode, ./local-live.ts) of a project someone who is not an admin may
 * change runs inside the sandbox their commands run in, never on the bare machine. On the real routes (SQLite), Alice
 * (not an admin) sets her project's live preview to a command that writes outside the project, looks for the app's
 * database and then serves on its port:
 *
 *  - with the sandbox (bubblewrap here), the preview answers, and nothing outside the project lands, the database
 *    reads as absent; the first person's own project's dev server is today's process on this machine (it lands);
 *  - with no sandbox (LOCAL_SANDBOX=off), opening Alice's preview is refused 403 with the reason and nothing starts.
 */
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { LightMyRequestResponse } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { CodeProject } from '../../../src/api/contract/index.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { addOrg, addPerson, personHeaders } from '../../test/people.ts';
import { localPrincipal } from '../auth/local.ts';
import { openForCode } from '../code/workspace.ts';

const suite = process.platform === 'linux' ? describe : describe.skip;

/** A free loopback port (listened on and let go). */
const freePort = (): Promise<number> =>
  new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      server.close(() => {
        resolve(typeof address === 'object' && address !== null ? address.port : 0);
      });
    });
  });

interface World {
  readonly t: TestServer;
  readonly root: string;
  readonly alice: { readonly id: string; readonly org: string };
  readonly hers: CodeProject;
  readonly own: CodeProject;
}

async function worldWith(config: Record<string, string>): Promise<World> {
  const root = await realpath(await mkdtemp(path.join(tmpdir(), 'cc-live-people-')));
  const t = await testServer({ PROJECTS_ROOT: path.join(root, 'projects'), ...config });
  const org = await addOrg(t.handle.db, 'Alice (personal)', true);
  const alice = { id: await addPerson(t.handle.db, { name: 'Alice', orgs: [{ orgId: org, role: 'owner' }] }), org };
  const hers = (
    await t.request('POST', '/v1/code/projects', {
      headers: personHeaders(alice.id, alice.org),
      body: { name: 'Hers', scope: 'personal', source: { kind: 'empty' } },
    })
  ).json<CodeProject>();
  const own = (
    await t.request('POST', '/v1/code/projects', {
      token: t.local.accessToken,
      body: { name: 'Own', source: { kind: 'empty' } },
    })
  ).json<CodeProject>();
  return { t, root, alice, hers, own };
}

suite('a non-admin’s live preview dev server runs sandboxed (accounts phase 5)', () => {
  let on: World;
  let off: World;
  const outside: string[] = [];

  const as = (world: World, who: 'alice' | 'owner') =>
    who === 'owner'
      ? { token: world.t.local.accessToken }
      : { headers: personHeaders(world.alice.id, world.alice.org) };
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

  /** Sets the project's live preview to the probing dev server; opens it; answers what landed and the answer. */
  async function probe(world: World, who: 'alice' | 'owner', project: CodeProject) {
    const dir = await realpath(await mkdtemp(path.join(tmpdir(), 'cc-live-outside-')));
    outside.push(dir);
    const tag = randomUUID().slice(0, 8);
    const port = await freePort();
    const database = world.t.url.replace(/^sqlite:/, '');
    const script = [
      `touch '${dir}/escaped-${tag}'`,
      `if [ -e '${database}' ]; then touch sees-db-${tag}; else touch no-db-${tag}; fi`,
      `exec node -e "require('http').createServer((q, r) => r.end('served')).listen(Number(process.env.PORT), '127.0.0.1')"`,
    ].join('; ');
    const set = await world.t.request('PUT', `/v1/projects/${project.id}/previews/live`, {
      ...as(world, who),
      body: { port, command: ['sh', '-c', script] },
    });
    expect(set.statusCode, set.body).toBe(200);
    const opened: LightMyRequestResponse = await world.t.request(
      'POST',
      `/v1/projects/${project.id}/previews/live/open`,
      {
        ...as(world, who),
      },
    );
    const folder = await folderOf(world, project.id);
    return {
      opened,
      landed: {
        escaped: existsSync(path.join(dir, `escaped-${tag}`)),
        seesDatabase: existsSync(path.join(folder, `sees-db-${tag}`)),
        ran: existsSync(path.join(folder, `sees-db-${tag}`)) || existsSync(path.join(folder, `no-db-${tag}`)),
      },
      port,
    };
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
    for (const dir of outside) await rm(dir, { recursive: true, force: true });
  });

  it('with the sandbox, Alice’s dev server serves, and nothing outside her project lands', async () => {
    const { opened, landed, port } = await probe(on, 'alice', on.hers);
    expect(opened.statusCode, opened.body).toBe(200);
    expect(landed).toEqual({ escaped: false, seesDatabase: false, ran: true });
    expect(await (await fetch(`http://127.0.0.1:${String(port)}/`)).text()).toBe('served');
  });

  it('the first person’s own dev server is today’s process on this machine', async () => {
    const { opened, landed } = await probe(on, 'owner', on.own);
    expect(opened.statusCode, opened.body).toBe(200);
    expect(landed).toEqual({ escaped: true, seesDatabase: true, ran: true });
  });

  it('with no sandbox, opening Alice’s preview is refused 403 with the reason; nothing ran', async () => {
    const { opened, landed } = await probe(off, 'alice', off.hers);
    expect(opened.statusCode, opened.body).toBe(403);
    expect(opened.json<{ error: { message: string } }>().error.message).toMatch(/without a sandbox/);
    expect(landed).toEqual({ escaped: false, seesDatabase: false, ran: false });
  });
});
