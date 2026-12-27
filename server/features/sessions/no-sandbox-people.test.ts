/**
 * Accounts phase 5 (2026-12-01): with no
 * sandbox on this machine (LOCAL_SANDBOX=off), the commands of a person who is not an admin never run directly on it.
 * On the real engine (SQLite), Alice (not an admin) in her own project and the first person in theirs:
 *
 *  - Alice's session host refuses every command (`cmd.run`) with a reason naming the missing sandbox, and nothing runs
 *    (a write outside the project never lands); the Code tab's test run is refused her 403 with the same reason.
 *  - The first person's commands run as before (the same write lands).
 *  - The same with the sandbox on but no bubblewrap here (`localSandboxSeams.tool` finds none): her command, Code
 *    terminal and test run are each refused with the reason.
 */
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { CodeProject } from '../../../src/api/contract/index.ts';
import type { Principal } from '../../core/auth/principal.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { addOrg, addPerson, personHeaders, personPrincipal } from '../../test/people.ts';
import { localPrincipal } from '../auth/local.ts';
import { defaultHosting } from './hosting.ts';
import { projectHookSandbox } from '../hooks/port.ts';
import { defaultProbes } from '../triggers/probes.ts';
import {
  localSandboxSeams,
  NO_SANDBOX_COMMANDS,
  NO_SANDBOX_TERMINAL,
  resetLocalSandboxSeams,
} from './local-sandbox.ts';

const suite = process.platform === 'linux' ? describe : describe.skip;

suite('no sandbox on this machine: a non-admin’s commands are refused (accounts phase 5)', () => {
  let t: TestServer;
  let root: string;
  let alice: { readonly id: string; readonly org: string };
  let aliceProject: CodeProject;
  let ownProject: CodeProject;

  beforeAll(async () => {
    root = await realpath(await mkdtemp(path.join(tmpdir(), 'cc-nosandbox-')));
    t = await testServer({ PROJECTS_ROOT: path.join(root, 'projects'), LOCAL_SANDBOX: 'off' });
    const org = await addOrg(t.handle.db, 'Alice (personal)', true);
    alice = { id: await addPerson(t.handle.db, { name: 'Alice', orgs: [{ orgId: org, role: 'owner' }] }), org };
    const made = await t.request('POST', '/v1/code/projects', {
      headers: personHeaders(alice.id, alice.org),
      body: { name: 'Hers', scope: 'personal', source: { kind: 'empty' } },
    });
    expect(made.statusCode, made.body).toBe(200);
    aliceProject = made.json<CodeProject>();
    ownProject = (
      await t.request('POST', '/v1/code/projects', {
        token: t.local.accessToken,
        body: { name: 'Own', source: { kind: 'empty' } },
      })
    ).json<CodeProject>();
  });
  afterAll(async () => {
    await t.close();
    await rm(root, { recursive: true, force: true });
  });

  /** One `cmd.run` writing outside the project, through the host a session of `principal` gets; what it answered. */
  async function writeOutside(principal: Principal, projectId: string) {
    const outside = await realpath(await mkdtemp(path.join(tmpdir(), 'cc-nosandbox-outside-')));
    const marker = path.join(outside, `escaped-${randomUUID().slice(0, 8)}`);
    const opened = await defaultHosting(t.built.services).harnessHost?.(principal, projectId, 'work');
    if (opened === undefined) throw new Error('no harness host');
    try {
      // The person's consent is held (as a session's accepted call is): only where it runs decides.
      const result = await opened.host.call(
        { id: 'c1', tool: 'cmd.run', input: { command: `touch '${marker}'` } },
        { grant: true },
      );
      return { result, landed: existsSync(marker) };
    } finally {
      await opened.dispose();
      await rm(outside, { recursive: true, force: true });
    }
  }

  it('Alice’s command is refused with the reason, and nothing runs', async () => {
    const principal = await personPrincipal(t.handle.db, alice.id, t.now(), alice.org);
    const { result, landed } = await writeOutside(principal, aliceProject.id);
    expect(landed).toBe(false);
    expect(result).toMatchObject({ ok: false, error: { code: 'permission_denied' } });
    expect(result.ok ? '' : result.error.message).toMatch(/without a sandbox/);
  });

  it('the Code tab’s test run is refused her 403 with the same reason', async () => {
    const refused = await t.request('POST', `/v1/code/projects/${aliceProject.id}/test-runs`, {
      headers: personHeaders(alice.id, alice.org),
      body: {},
    });
    expect(refused.statusCode, refused.body).toBe(403);
    expect(refused.json<{ error: { message: string } }>().error.message).toMatch(/without a sandbox/);
  });

  it('the first person’s command runs as before', async () => {
    const { result, landed } = await writeOutside(await localPrincipal(t.handle.db, t.now()), ownProject.id);
    expect(result).toMatchObject({ ok: true });
    expect(landed).toBe(true);
  });
});

suite('no bubblewrap on this machine (the probe made to find none): the same refusals', () => {
  let t: TestServer;
  let root: string;
  let alice: { readonly id: string; readonly org: string };
  let project: CodeProject;

  beforeAll(async () => {
    localSandboxSeams.tool = () => Promise.resolve(null);
    root = await realpath(await mkdtemp(path.join(tmpdir(), 'cc-nobwrap-')));
    t = await testServer({ PROJECTS_ROOT: path.join(root, 'projects') });
    const org = await addOrg(t.handle.db, 'Alice (personal)', true);
    alice = { id: await addPerson(t.handle.db, { name: 'Alice', orgs: [{ orgId: org, role: 'owner' }] }), org };
    project = (
      await t.request('POST', '/v1/code/projects', {
        headers: personHeaders(alice.id, alice.org),
        body: { name: 'Hers', scope: 'personal', source: { kind: 'empty' } },
      })
    ).json<CodeProject>();
  });
  afterAll(async () => {
    resetLocalSandboxSeams();
    await t.close();
    await rm(root, { recursive: true, force: true });
  });

  it('Alice’s command, terminal and test run are refused with the reason; nothing runs', async () => {
    const outside = await realpath(await mkdtemp(path.join(tmpdir(), 'cc-nobwrap-outside-')));
    const marker = path.join(outside, 'escaped');
    const principal = await personPrincipal(t.handle.db, alice.id, t.now(), alice.org);
    const opened = await defaultHosting(t.built.services).harnessHost?.(principal, project.id, 'work');
    if (opened === undefined) throw new Error('no harness host');
    const result = await opened.host.call(
      { id: 'c1', tool: 'cmd.run', input: { command: `touch '${marker}'` } },
      { grant: true },
    );
    await opened.dispose();
    expect(result).toMatchObject({
      ok: false,
      error: { code: 'permission_denied', message: NO_SANDBOX_COMMANDS, details: { reason: 'no_sandbox' } },
    });
    expect(existsSync(marker)).toBe(false);
    await rm(outside, { recursive: true, force: true });
    const as = { headers: personHeaders(alice.id, alice.org) };
    const terminal = await t.request('POST', `/v1/code/projects/${project.id}/terminals`, {
      ...as,
      body: { cols: 80, rows: 24 },
    });
    expect(terminal.statusCode).toBe(403);
    expect(terminal.json<{ error: { message: string } }>().error.message).toBe(NO_SANDBOX_TERMINAL);
    const tests = await t.request('POST', `/v1/code/projects/${project.id}/test-runs`, { ...as, body: {} });
    expect(tests.statusCode).toBe(403);
    expect(tests.json<{ error: { message: string } }>().error.message).toBe(NO_SANDBOX_COMMANDS);
  });
});

suite('no sandbox: a non-admin’s project hooks and monitor checks never run on this machine either', () => {
  let t: TestServer;
  let root: string;
  let alice: { readonly id: string; readonly org: string };
  let project: CodeProject;
  let own: CodeProject;

  beforeAll(async () => {
    root = await realpath(await mkdtemp(path.join(tmpdir(), 'cc-nosandbox-hooks-')));
    t = await testServer({ PROJECTS_ROOT: path.join(root, 'projects'), LOCAL_SANDBOX: 'off' });
    const org = await addOrg(t.handle.db, 'Alice (personal)', true);
    alice = { id: await addPerson(t.handle.db, { name: 'Alice', orgs: [{ orgId: org, role: 'owner' }] }), org };
    project = (
      await t.request('POST', '/v1/code/projects', {
        headers: personHeaders(alice.id, alice.org),
        body: { name: 'Hers', scope: 'personal', source: { kind: 'empty' } },
      })
    ).json<CodeProject>();
    own = (
      await t.request('POST', '/v1/code/projects', {
        token: t.local.accessToken,
        body: { name: 'Own', source: { kind: 'empty' } },
      })
    ).json<CodeProject>();
  });
  afterAll(async () => {
    await t.close();
    await rm(root, { recursive: true, force: true });
  });

  it('her hooks are this machine’s (`hub`: none run), her checks answer why; the first person’s run as before', async () => {
    const principal = await personPrincipal(t.handle.db, alice.id, t.now(), alice.org);
    const admin = await localPrincipal(t.handle.db, t.now());
    const signal = new AbortController().signal;
    expect((await projectHookSandbox(t.built.services, principal)(project.id, signal))?.where).toBe('hub');
    expect((await projectHookSandbox(t.built.services, admin)(own.id, signal))?.where).toBe('leased');
    const probes = defaultProbes(t.built.services);
    expect(await probes.command(principal, project.id, 'echo ran', signal)).toEqual({
      exitCode: null,
      output: NO_SANDBOX_COMMANDS,
    });
    expect(await probes.command(admin, own.id, 'echo ran', signal)).toMatchObject({ exitCode: 0 });
  });
});
