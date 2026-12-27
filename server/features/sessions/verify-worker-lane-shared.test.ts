/**
 * A worker on its own lane and the shared copies (A4g.9; backlog shared-file-write-not-on-disk and
 * shared-file-stale-slots-wedge, 2026-12-13/14). The parent chat, in the project's folder, has a shared copy of
 * `shared.ts` open; its worker works in a `session/…` lane of its own. Before, every shared copy of a project was
 * written to ONE folder (whichever session readied co-editing first) and the write guard asked by project and path:
 *
 *  - the worker's release_shared with then "write" answered written, but the file landed in the parent's folder, never
 *    the worker's worktree (where read_file then said not_found);
 *  - the worker's plain write_file of `shared.ts` in its OWN worktree was refused "is shared", routed to the parent's
 *    copy of the project folder's file;
 *  - the worker's copy outlived the worker, holding a slot for good.
 *
 * Now: a release with write lands in the writer's own tree (its folders made) and says where; a file in a lane's tree is
 * never routed to the project folder's copy; and a worker that has finished leaves every copy it joined.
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
import { coEditingOf } from '../co-editing/workspace.ts';
import { LOCAL_MODULES } from '../index.ts';
import { defaultHosting, setSessionHosting } from './hosting.ts';
import { reply, startSession } from './service.ts';

const TOKEN = randomBytes(24).toString('hex');
const NEW_FILE = 'game/src/drive/vehicle.ts';
const NEW_TEXT = 'export const speed = 1;\n';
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

interface Call {
  readonly name: string;
  readonly input: unknown;
}
const workerSteps: readonly ((results: readonly string[]) => Call)[] = [
  () => ({ name: 'write_file', input: { path: 'shared.ts', content: 'export const a = 2;\n', overwrite: true } }),
  () => ({ name: 'open_shared_file', input: { path: NEW_FILE } }),
  () => ({ name: 'claim_region', input: { path: NEW_FILE, excerpt: '' } }),
  (results) => ({
    name: 'edit_shared',
    input: {
      path: NEW_FILE,
      claimId: /"id":"([^"]+)"/.exec(results[2] ?? '')?.[1] ?? '',
      oldText: '',
      newText: NEW_TEXT,
    },
  }),
  () => ({ name: 'release_shared', input: { path: NEW_FILE, then: 'write' } }),
];

const rootResults: string[][] = [];
let workerResults: string[] = [];
const model: ModelPort = {
  async *stream(request) {
    await new Promise((resolve) => setTimeout(resolve, 2));
    const results = resultsOf(request);
    // Auto mode's reviewer lets every action through.
    if (request.ledger.kind === 'reviewerCheck') {
      yield { type: 'text.delta', text: '{"verdict":"allow"}' };
      yield done('end_turn');
      return;
    }
    if (request.tools.length === 0) {
      yield { type: 'text.delta', text: '{"findings": []}' };
      yield done('end_turn');
      return;
    }
    if (request.ledger.kind === 'subagent') {
      workerResults = results;
      const step = workerSteps[results.length];
      if (step !== undefined) {
        const call = step(results);
        yield { type: 'tool_use', id: `w-${String(results.length)}`, name: call.name, input: call.input };
        yield done('tool_use');
        return;
      }
      yield { type: 'text.delta', text: 'done' };
      yield done('end_turn');
      return;
    }
    rootResults.push(results);
    if (results.length === 0) {
      yield { type: 'tool_use', id: 'r-0', name: 'open_shared_file', input: { path: 'shared.ts' } };
      yield done('tool_use');
      return;
    }
    if (results.length === 1) {
      yield {
        type: 'tool_use',
        id: 'r-1',
        name: 'start_subagent',
        input: {
          role: 'coder',
          title: 'lane worker',
          task: 'Make the vehicle.',
          lane: { laneId: 'l-1', branch: 'agent/lane-worker' },
        },
      };
      yield done('tool_use');
      return;
    }
    if (results.length === 2) {
      const id = (JSON.parse(results[1] ?? '{}') as { subagentId?: string }).subagentId ?? '';
      yield { type: 'tool_use', id: 'r-2', name: 'wait_for_subagent', input: { subagentId: id } };
      yield done('tool_use');
      return;
    }
    yield { type: 'text.delta', text: 'Done.' };
    yield done('end_turn');
  },
};

describe('a worker on its own lane and the shared copies', () => {
  let t: TestServer;
  let root: string;
  let projectId: string;
  let dir: string;
  let principal: Principal;

  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'cc-worker-lane-shared-'));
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
    writeFileSync(path.join(dir, 'shared.ts'), 'export const a = 1;\n');
    git(dir, 'add', '-A', '--', '.', ':(exclude).cuckcode');
    git(dir, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '-q', '--no-verify', '-m', 'start');
  });
  afterAll(async () => {
    setSessionHosting(t.built.services, null);
    await t.close();
    await rm(root, { recursive: true, force: true });
  });

  it('writes in its own worktree, is never routed to the folder’s copy, and leaves its copies when done', async () => {
    const session = await startSession(t.built.services, principal, projectId, { mode: 'auto', title: 'parent' });
    let last: StreamEvent | null = null;
    for await (const event of reply(
      t.built.services,
      principal,
      session.id,
      'run-1',
      'go',
      AbortSignal.timeout(90_000),
    ))
      last = event;
    expect(last?.type, JSON.stringify({ rootResults, workerResults })).toBe('message.completed');
    const started = JSON.parse(rootResults[2]?.[1] ?? '{}') as { subagentId?: string; error?: string };
    expect(started.error, 'the lane is not refused').toBeUndefined();
    const waited = JSON.parse(rootResults[3]?.[2] ?? '{}') as { status?: string; worktree?: { path: string } | null };
    // Its round ended (the end-of-turn gates may call it not done: they are not what this proves).
    expect(waited.status, JSON.stringify(rootResults)).toMatch(/^(done|failed)$/);
    const tree = waited.worktree?.path ?? '/nowhere';
    expect.soft(tree).not.toBe(dir);

    // The parent's copy of the folder's shared.ts does not reach the worker's own tree.
    expect
      .soft(workerResults[0] ?? '', 'write_file in its own tree is not routed to the folder’s copy')
      .not.toContain('is shared');
    expect.soft(readFileSync(path.join(tree, 'shared.ts'), 'utf8'), workerResults[0]).toBe('export const a = 2;\n');
    expect
      .soft(readFileSync(path.join(dir, 'shared.ts'), 'utf8'), 'the folder keeps its own text')
      .toBe('export const a = 1;\n');

    // release_shared with "write" lands in the worker's own tree, its folders made, and says where.
    const released = workerResults[4] ?? '';
    expect.soft(released, JSON.stringify(workerResults)).toContain('"written":1');
    expect.soft(released).toContain(JSON.stringify(path.join(tree, NEW_FILE)).slice(1, -1));
    expect.soft(readFileSync(path.join(tree, NEW_FILE), 'utf8')).toBe(NEW_TEXT);
    expect.soft(existsSync(path.join(dir, NEW_FILE)), 'the project folder is untouched').toBe(false);

    // The worker has finished: it holds no slot on any copy, and its copy of the new file has ended.
    const copies = coEditingOf(t.built.services).service.list(projectId);
    const worker = started.subagentId ?? '';
    expect.soft(copies.filter((copy) => copy.agents().includes(worker)).map((copy) => copy.path)).toEqual([]);
    expect.soft(copies.map((copy) => copy.path)).toEqual(['shared.ts']);
    expect.soft(copies[0]?.agents()).toEqual([session.id]);
  }, 150_000);
});
