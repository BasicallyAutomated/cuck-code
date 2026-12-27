/**
 * `create_worktree` (2026-12-02: agent trees on local disk, not inside the project folder on the share): the
 * session tool and the MCP tool make a hub tree under WORKTREES_ROOT, `<root>/<projectId>/<branch, / as _>`, through
 * the panel's own create, so it is in the registry (list_worktrees shows it, wipe_worktree removes it). Real server,
 * real git, a temp projects root and a separate temp worktrees root.
 *
 * Fails on the code before it: neither tool exists (the session offers no `create_worktree`, the catalogue has none).
 * Negative controls in the file: the main branch and a malformed branch are refused and nothing is made.
 */
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { CodeProject } from '../../../src/api/contract/index.ts';
import { CODE_PROFILE, createRuntime } from '../../../packages/agent-runtime/src/index.ts';
import { done, fakePorts, scriptedModel } from '../../../packages/agent-runtime/src/testing/index.ts';
import { attachHostExtension } from '../../../packages/agent-runtime/src/tools/agents/extension.ts';
import { WORKTREES, type WorktreeView } from '../../../packages/agent-runtime/src/tools/worktrees/index.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { localPrincipal } from '../auth/local.ts';
import { openForCode } from '../code/workspace.ts';
import { MCP_TOOLS } from '../mcp/catalogue.ts';
import type { ToolContext } from '../mcp/registry.ts';
import { createWorktreeTool } from '../mcp/tools/worktrees.ts';
import { worktreesToolPortOf } from './worktrees-tool-port.ts';

const IDENTITY = {
  GIT_AUTHOR_NAME: 'Hub',
  GIT_AUTHOR_EMAIL: 'hub@example.com',
  GIT_COMMITTER_NAME: 'Hub',
  GIT_COMMITTER_EMAIL: 'hub@example.com',
};
const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', args, { cwd, encoding: 'utf8', env: { ...process.env, ...IDENTITY } }).trim();

const suite = process.platform === 'win32' ? describe.skip : describe;

suite('create_worktree: an agent’s tree lands under WORKTREES_ROOT, in the registry', () => {
  let t: TestServer;
  let worktreesRoot: string;
  let repo: string;
  let projectId: string;
  const temps: string[] = [];

  const port = async () => {
    const found = worktreesToolPortOf(t.built.services, await localPrincipal(t.built.services.db, t.now()));
    if (found === undefined) throw new Error('the machines module did not provide the trees’ operations');
    return found;
  };

  /** One session turn calling `calls` (the person allows anything asked). */
  async function aiTurn(calls: readonly { name: string; input: unknown }[]) {
    const model = scriptedModel([
      [...calls.map((one, i) => ({ type: 'tool_use' as const, id: `c${String(i)}`, ...one })), done('tool_use')],
      [done('end_turn')],
    ]);
    const runtime = createRuntime(
      attachHostExtension(fakePorts({ model }), WORKTREES, await port()),
      { ...CODE_PROFILE, toolFolders: ['worktrees'], maxStepsPerTurn: 4 },
      { jsonSchemaOf: () => ({ type: 'object' }) },
    );
    const session = await runtime.createSession({
      projectId,
      title: 'trees',
      mode: 'ask',
      ceiling: { max: 'bypass', reason: 'keys' },
    });
    const result = await runtime.runTurn(
      session.id,
      'Make yourself a tree for the fix.',
      { emit: () => undefined, askPerson: () => Promise.resolve('allow_once') },
      new AbortController().signal,
    );
    return result.steps.flatMap((step) =>
      step.kind === 'tool' ? [{ name: step.call.name, outcome: step.outcome }] : [],
    );
  }

  beforeAll(async () => {
    Object.assign(process.env, IDENTITY);
    const projectsRoot = await realpath(await mkdtemp(path.join(tmpdir(), 'cc-create-tree-projects-')));
    worktreesRoot = await realpath(await mkdtemp(path.join(tmpdir(), 'cc-create-tree-worktrees-')));
    temps.push(projectsRoot, worktreesRoot);
    t = await testServer({ PROJECTS_ROOT: projectsRoot, WORKTREES_ROOT: worktreesRoot });
    const created = await t.request('POST', '/v1/code/projects', {
      token: t.local.accessToken,
      body: { name: 'Agent trees', source: { kind: 'empty' } },
    });
    expect(created.statusCode, created.body).toBe(200);
    projectId = created.json<CodeProject>().id;
    const principal = await localPrincipal(t.built.services.db, t.now());
    repo = (await openForCode(t.built.services.db, t.built.services, principal, projectId, 'read')).dir;
    if (!existsSync(path.join(repo, '.git'))) git(repo, 'init', '-q', '-b', 'main');
    await writeFile(path.join(repo, 'README.md'), '# Agent trees\n');
    git(repo, 'add', '-A');
    git(repo, 'commit', '-qm', 'chore: start');
  }, 120_000);

  afterAll(async () => {
    await t.close();
    for (const dir of temps) await rm(dir, { recursive: true, force: true });
  });

  it('the session tool makes the tree under WORKTREES_ROOT; list_worktrees shows it; wipe_worktree removes it', async () => {
    const steps = await aiTurn([{ name: 'create_worktree', input: { branch: 'agent/fix-login' } }]);
    expect(steps.map((step) => step.name)).toEqual(['create_worktree']);
    const outcome = steps[0]?.outcome as { ok: boolean; value?: WorktreeView; message?: string };
    expect(outcome.ok, outcome.message).toBe(true);
    const tree = outcome.value as WorktreeView;
    expect(tree.path).toBe(path.join(worktreesRoot, projectId, 'agent_fix-login'));
    expect(path.relative(repo, tree.path).startsWith('..')).toBe(true);
    expect(git(tree.path, 'branch', '--show-current')).toBe('agent/fix-login');
    expect(tree).toMatchObject({ device: expect.any(String) as string, machineId: null, purpose: 'manual' });

    const trees = await port();
    const listed = await trees.listProject({} as never, projectId);
    expect(listed.ok && listed.value.trees.map((one) => one.path)).toContain(tree.path);
    const wiped = await trees.wipe({} as never, { projectId, treeId: tree.id, mode: null });
    expect(wiped.ok && wiped.value.outcome).toBe('wiped');
    expect(existsSync(tree.path)).toBe(false);
  });

  it('the MCP tool (lent to Claude Code runs) makes it there too', async () => {
    expect(MCP_TOOLS.map((tool) => tool.name)).toContain('create_worktree');
    const principal = await localPrincipal(t.built.services.db, t.now());
    const ctx = {
      connection: {
        id: 'c1',
        userId: t.local.userId,
        label: 'Claude Code',
        client: 'claude-code',
        writeScopes: ['code.machines'],
        orgIds: [],
        projectIds: [],
        everyProject: true,
      },
      services: t.built.services,
      seams: {},
      ip: '127.0.0.1',
      projectId,
      as: (_orgId, work) => work(t.built.services.db, principal),
      elicit: () => Promise.reject(new Error('create_worktree asks nothing')),
    } as ToolContext;
    const tree = (await createWorktreeTool.run(ctx, { branch: 'agent/from-claude' })) as WorktreeView;
    expect(tree.path).toBe(path.join(worktreesRoot, projectId, 'agent_from-claude'));
    expect(git(tree.path, 'branch', '--show-current')).toBe('agent/from-claude');
  });

  it('negative controls: the main branch and a malformed branch are refused, and nothing is made', async () => {
    const trees = await port();
    for (const branch of ['main', '../escape', '-x']) {
      const answer = await trees.create?.({} as never, { projectId, branch, base: null });
      expect(answer?.ok, branch).toBe(false);
    }
    expect(git(repo, 'worktree', 'list', '--porcelain').match(/^worktree /gm)?.length).toBe(2);
  });
});
