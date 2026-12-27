/**
 * run_tests with no lane (backlog D-permissions-03): a chat works in the project folder with no lane, and its
 * run_tests runs the project's test command on a snapshot of that folder instead of refusing.
 */
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { testServer, type TestServer } from '../../test/harness.ts';
import { localPrincipal } from '../auth/local.ts';
import { LOCAL_MODULES } from '../index.ts';
import { sessionTestsPort } from './tool-ports.ts';

const TOKEN = randomBytes(24).toString('hex');

describe('run_tests in a session with no lane', () => {
  let t: TestServer;
  let root: string;
  let projectId: string;

  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'cc-nolane-tests-'));
    t = await testServer({ LOCAL_TOKEN: TOKEN, PROJECTS_ROOT: root }, LOCAL_MODULES);
    const made = await t.request('POST', '/v1/code/projects', {
      token: TOKEN,
      body: { name: 'N', source: { kind: 'empty' } },
    });
    projectId = made.json<{ id: string }>().id;
  });
  afterAll(async () => {
    await t.close();
    await rm(root, { recursive: true, force: true });
  });

  it('starts a job on the project folder instead of refusing, for any step selection', async () => {
    const port = sessionTestsPort(t.built.services, await localPrincipal(t.built.services.db, new Date()), projectId);
    for (const targeted of [true, false]) {
      const started = await port.start('no-lane-session', { targeted });
      expect(started).toMatchObject({ ok: true });
      if (!started.ok) continue;
      expect((await port.get('no-lane-session', started.job.id))?.id).toBe(started.job.id);
    }
  });
});
