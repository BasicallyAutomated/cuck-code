/**
 * A worker on its own lane, end to end (2026-12-11; ./worker-lanes.ts). A parent starts a worker with a lane on a project
 * that is a git repository: the worker gets a `session/…` lane of its own from the folder's branch, its write_file lands
 * in that lane's worktree (never the project folder), and its outcome names the worktree. Before, the lane was refused
 * and the parent made a worktree by hand outside the project, where the worker's tools could
 * not write.
 */
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { ModelEvent, ModelPort, ModelRequest } from '@cuckcode/agent-runtime';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { StreamEvent } from '../../../src/api/contract/index.ts';
import type { Principal } from '../../core/auth/principal.ts';
import { withTenant } from '../../core/db/tenancy.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { localPrincipal } from '../auth/local.ts';
import { openForCode } from '../code/workspace.ts';
import { LOCAL_MODULES } from '../index.ts';
import { laneWorkspacesOf } from '../lanes/workspace.ts';
import { defaultHosting, setSessionHosting } from './hosting.ts';
import { reply, startSession } from './service.ts';

const TOKEN = randomBytes(24).toString('hex');
const usage = { inputTokens: 10, outputTokens: 5, cacheReadTokens: 0, cacheWriteTokens: 0 };
const done = (stopReason: 'end_turn' | 'tool_use'): ModelEvent => ({
  type: 'done',
  stopReason,
  modelId: 'scripted',
  tier: null,
  usage,
  hops: [],
});
const resultsOf = (request: ModelRequest): string[] =>
  request.messages.flatMap((m) => m.content).flatMap((part) => (part.type === 'tool_result' ? [part.content] : []));
const git = (dir: string, ...args: string[]): string =>
  execFileSync('git', ['-C', dir, '-c', 'core.hooksPath=/dev/null', ...args], { encoding: 'utf8' }).trim();

const rootResults: string[][] = [];
const model: ModelPort = {
  async *stream(request) {
    await new Promise((resolve) => setTimeout(resolve, 2));
    const results = resultsOf(request);
    // A helper with no tools (the router, the end-of-turn review): nothing to say against the work.
    if (request.tools.length === 0) {
      yield { type: 'text.delta', text: '{"findings": []}' };
      yield done('end_turn');
      return;
    }
    if (request.ledger.kind === 'subagent') {
      if (results.length === 0) {
        yield {
          type: 'tool_use',
          id: 'w-1',
          name: 'write_file',
          input: { path: 'from-worker.txt', content: 'written in my own lane\n' },
        };
        yield done('tool_use');
        return;
      }
      yield { type: 'text.delta', text: 'wrote from-worker.txt' };
      yield done('end_turn');
      return;
    }
    rootResults.push(results);
    if (results.length === 0) {
      yield {
        type: 'tool_use',
        id: 'r-0',
        name: 'start_subagent',
        input: {
          role: 'coder',
          title: 'lane worker',
          task: 'Write from-worker.txt.',
          lane: { laneId: 'l-1', branch: 'agent/lane-worker' },
        },
      };
      yield done('tool_use');
      return;
    }
    if (results.length === 1) {
      const id = (JSON.parse(results[0] ?? '{}') as { subagentId?: string }).subagentId ?? '';
      yield { type: 'tool_use', id: 'r-1', name: 'wait_for_subagent', input: { subagentId: id } };
      yield done('tool_use');
      return;
    }
    yield { type: 'text.delta', text: 'Done.' };
    yield done('end_turn');
  },
};

describe('a worker on its own lane', () => {
  let t: TestServer;
  let root: string;
  let projectId: string;
  let dir: string;
  let principal: Principal;

  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'cc-worker-lane-'));
    t = await testServer({ LOCAL_TOKEN: TOKEN, PROJECTS_ROOT: root, LOCAL_SANDBOX: 'off' }, LOCAL_MODULES);
    const services = t.built.services;
    setSessionHosting(services, { ...defaultHosting(services), model: () => model });
    const response = await t.request('POST', '/v1/code/projects', {
      token: TOKEN,
      body: { name: 'Lanes', source: { kind: 'empty' } },
    });
    projectId = response.json<{ id: string }>().id;
    principal = await localPrincipal(t.handle.db, new Date());
    dir = (
      await withTenant(services.db, { userId: principal.userId, orgId: principal.org?.id ?? null }, (db) =>
        openForCode(db, services, principal, projectId, 'read'),
      )
    ).dir;
    if (!existsSync(path.join(dir, '.git'))) git(dir, 'init', '-q', '-b', 'main');
    writeFileSync(path.join(dir, 'README.md'), '# lanes\n');
    git(dir, 'add', '-A', '--', '.', ':(exclude).cuckcode');
    git(dir, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '-q', '--no-verify', '-m', 'start');
  });
  afterAll(async () => {
    setSessionHosting(t.built.services, null);
    await t.close();
    await rm(root, { recursive: true, force: true });
  });

  it('writes in its own worktree, never the project folder', async () => {
    const session = await startSession(t.built.services, principal, projectId, { mode: 'acceptEdits', title: 'parent' });
    let last: StreamEvent | null = null;
    for await (const event of reply(
      t.built.services,
      principal,
      session.id,
      'run-1',
      'go',
      AbortSignal.timeout(60_000),
    ))
      last = event;
    expect(last?.type).toBe('message.completed');
    const started = JSON.parse(rootResults[1]?.[0] ?? '{}') as { subagentId?: string; error?: string };
    expect(started.error, 'the lane is not refused').toBeUndefined();
    const waited = JSON.parse(rootResults[2]?.[1] ?? '{}') as {
      status?: string;
      worktree?: { path: string; branch: string } | null;
    };
    expect(waited.status, JSON.stringify(rootResults)).toBe('done');
    const worktree = waited.worktree ?? null;
    expect(worktree?.branch).toMatch(/^session\//);
    expect(readFileSync(path.join(worktree?.path ?? '/nowhere', 'from-worker.txt'), 'utf8')).toBe(
      'written in my own lane\n',
    );
    expect(existsSync(path.join(dir, 'from-worker.txt')), 'the project folder is untouched').toBe(false);
    const lane = await laneWorkspacesOf(t.built.services).laneOfSession(projectId, started.subagentId ?? '');
    expect(lane?.base).toBe('main');
  }, 120_000);
});
