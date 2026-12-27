/**
 * The chat's agent moves its chat into its own lane (2026-12-11; ./own-lane-tool.ts). In a git project: the chat gets its own `session/…` lane from the
 * folder's branch, and the reply that continues there is queued to start once this one ends. A worker is refused (its
 * lane comes from start_subagent), and asking twice keeps the one lane.
 */
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, writeFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Principal } from '../../core/auth/principal.ts';
import { withTenant } from '../../core/db/tenancy.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { localPrincipal } from '../auth/local.ts';
import { openForCode } from '../code/workspace.ts';
import { LOCAL_MODULES } from '../index.ts';
import { laneWorkspacesOf } from '../lanes/workspace.ts';
import { queueHarness } from '../work-queue/verify-queue.test-support.ts';
import { CONTINUE_IN_LANE, ownLaneAccess } from './own-lane-tool.ts';
import { startSession } from './service.ts';

const TOKEN = randomBytes(24).toString('hex');
const git = (dir: string, ...args: string[]): string =>
  execFileSync('git', ['-C', dir, '-c', 'core.hooksPath=/dev/null', ...args], { encoding: 'utf8' }).trim();

describe('work_in_own_lane', () => {
  let t: TestServer;
  let root: string;
  let projectId: string;
  let principal: Principal;

  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'cc-own-lane-tool-'));
    t = await testServer({ LOCAL_TOKEN: TOKEN, PROJECTS_ROOT: root, LOCAL_SANDBOX: 'off' }, [
      ...LOCAL_MODULES,
      queueHarness({ options: { concurrency: 0 } }),
    ]);
    const services = t.built.services;
    projectId = (
      await t.request('POST', '/v1/code/projects', { token: TOKEN, body: { name: 'Own', source: { kind: 'empty' } } })
    ).json<{ id: string }>().id;
    principal = await localPrincipal(t.handle.db, new Date());
    const dir = (
      await withTenant(services.db, { userId: principal.userId, orgId: principal.org?.id ?? null }, (db) =>
        openForCode(db, services, principal, projectId, 'read'),
      )
    ).dir;
    if (!existsSync(path.join(dir, '.git'))) git(dir, 'init', '-q', '-b', 'main');
    writeFileSync(path.join(dir, 'README.md'), '# own\n');
    git(dir, 'add', '-A', '--', '.', ':(exclude).cuckcode');
    git(dir, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '-q', '--no-verify', '-m', 'start');
  });
  const queuedFor = async (sessionId: string) =>
    (await sql<{ work: unknown }>`select work from work_runs`.execute(t.handle.db)).rows
      .map((row) => (typeof row.work === 'string' ? JSON.parse(row.work) : row.work) as { sessionId: string })
      .filter((work) => work.sessionId === sessionId);
  afterAll(async () => {
    await t.close();
    await rm(root, { recursive: true, force: true });
  });

  it('opens the chat’s own lane and queues the reply that continues there', async () => {
    const session = await startSession(t.built.services, principal, projectId, { mode: 'acceptEdits', title: 'mover' });
    const access = ownLaneAccess(t.built.services, principal);
    const answer = await access.open(session, 'the person asked for a branch', new AbortController().signal);
    expect(answer.ok).toBe(true);
    if (!answer.ok) return;
    expect(answer.value.branch).toMatch(/^session\//);
    expect(answer.value.base).toBe('main');
    expect(answer.value.opened).toBe(true);
    const lane = await laneWorkspacesOf(t.built.services).laneOfSession(projectId, session.id);
    expect(lane?.branch).toBe(answer.value.branch);
    const runs = await sql<{ work: unknown }>`select work from work_runs`.execute(t.handle.db);
    const queued = runs.rows.map(
      (row) => (typeof row.work === 'string' ? JSON.parse(row.work) : row.work) as { sessionId: string; input: string },
    );
    expect(queued).toHaveLength(1);
    expect(queued[0]?.sessionId).toBe(session.id);
    expect(queued[0]?.input.startsWith(CONTINUE_IN_LANE)).toBe(true);

    // Asked again: the same lane, no second queued reply.
    const again = await access.open(session, 'again', new AbortController().signal);
    expect(again.ok && again.value.opened).toBe(false);
    expect(await queuedFor(session.id)).toHaveLength(1);
  });

  it('joins another chat’s lane, and leaves it again for the project folder', async () => {
    const access = ownLaneAccess(t.built.services, principal);
    const workspaces = laneWorkspacesOf(t.built.services);
    const owner = await startSession(t.built.services, principal, projectId, { mode: 'acceptEdits', title: 'owner' });
    const opened = await access.open(owner, 'keep it apart', new AbortController().signal);
    const lane = await workspaces.laneOfSession(projectId, owner.id);
    expect(opened.ok && lane !== null).toBe(true);

    const joiner = await startSession(t.built.services, principal, projectId, { mode: 'acceptEdits', title: 'joiner' });
    const unknown = await access.join?.(joiner, 'no-such-lane', 'x y z', new AbortController().signal);
    expect(unknown?.ok).toBe(false);
    const joined = await access.join?.(joiner, lane?.id ?? '', 'help on that work', new AbortController().signal);
    expect(joined?.ok && joined.value.branch).toBe(lane?.branch);
    expect((await workspaces.laneOfSession(projectId, joiner.id))?.id).toBe(lane?.id);
    expect((await workspaces.laneOfSession(projectId, owner.id))?.id, 'the owner stays').toBe(lane?.id);

    const left = await access.leave?.(joiner, 'done helping', new AbortController().signal);
    expect(left?.ok).toBe(true);
    expect(await workspaces.laneOfSession(projectId, joiner.id)).toBeNull();
    expect((await workspaces.laneOfSession(projectId, owner.id))?.id).toBe(lane?.id);
    expect((await access.leave?.(joiner, 'again', new AbortController().signal))?.ok).toBe(false);
    const inputs = (await sql<{ work: unknown }>`select work from work_runs`.execute(t.handle.db)).rows.map(
      (row) => ((typeof row.work === 'string' ? JSON.parse(row.work) : row.work) as { input: string }).input,
    );
    expect(inputs.some((input) => input.startsWith('Continue in lane'))).toBe(true);
    expect(inputs.some((input) => input.startsWith('Continue in the project folder'))).toBe(true);
  });

  it('refuses a worker: its lane comes from start_subagent', async () => {
    const session = await startSession(t.built.services, principal, projectId, { mode: 'acceptEdits', title: 'w' });
    const answer = await ownLaneAccess(t.built.services, principal).open(
      { ...session, parentId: 'parent-1' },
      'x y z',
      new AbortController().signal,
    );
    expect(answer.ok).toBe(false);
    if (!answer.ok) expect(answer.reason).toMatch(/start_subagent/);
  });
});
