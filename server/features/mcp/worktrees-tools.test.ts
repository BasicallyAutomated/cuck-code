/**
 * The working-tree tools on this app's MCP server (devices D8): `wipe_worktree` is a write offered only to a
 * connection holding `code.machines`, it asks the person before anything happens (a decline runs nothing), and the
 * canonical repository cannot even be named (it has no tree id). `list_worktrees` is a read every connection holds.
 */
import { describe, expect, it } from 'vitest';
import type { AppServices } from '../../core/module.ts';
import { provideWorktreeOperations, type WorktreeOperations } from '../machines/worktrees-tool-port.ts';
import type { LiveConnection } from './connections.ts';
import { McpRegistry, type ToolContext } from './registry.ts';
import { READ_SCOPE, type McpScope } from './scopes.ts';
import { listWorktreesTool, wipeWorktreeTool } from './tools/worktrees.ts';
import { runWrite } from './writes.ts';

const PROJECT = '5f0b5a8e-0a3e-4c51-9d7e-7d0a3f6f1c11';
const TREE = '9a1c4b52-6a77-4e0e-8c3a-2b1f0e6d7c22';

const connection: LiveConnection = {
  id: 'c1',
  userId: 'u1',
  label: 'Claude Code',
  client: 'claude-code',
  writeScopes: ['code.machines'],
  orgIds: [],
  projectIds: [],
  everyProject: true,
};

function context(answer: 'accept' | 'decline'): { ctx: ToolContext; wiped: string[] } {
  const wiped: string[] = [];
  const services = {} as AppServices;
  const operations: WorktreeOperations = {
    listProject: () => Promise.reject(new Error('not used')),
    listDevice: () => Promise.reject(new Error('not used')),
    wipeTree: (_principal, _projectId, treeId) => {
      wiped.push(treeId);
      return Promise.resolve({ scope: 'tree', mode: null, results: [], trees: [] });
    },
  };
  provideWorktreeOperations(services, operations);
  const ctx: ToolContext = {
    connection,
    services,
    seams: {},
    ip: '127.0.0.1',
    as: () => Promise.reject(new Error('the run must not start before the person approves')),
    elicit: () =>
      Promise.resolve(answer === 'accept' ? { action: 'accept', content: { approve: true } } : { action: 'decline' }),
  };
  return { ctx, wiped };
}

describe('MCP working-tree tools', () => {
  it('wipe_worktree is a write under code.machines that asks first; list_worktrees is a read', () => {
    expect(wipeWorktreeTool).toMatchObject({ kind: 'write', scope: 'code.machines', approval: 'required' });
    expect(listWorktreesTool.kind).toBe('read');
    const registry = new McpRegistry([listWorktreesTool, wipeWorktreeTool]);
    const readOnly = new Set<McpScope>([READ_SCOPE]);
    expect(registry.offered(readOnly, {}).map((tool) => tool.name)).toEqual(['list_worktrees']);
    const machines = new Set<McpScope>([READ_SCOPE, 'code.machines']);
    expect(registry.offered(machines, {}).map((tool) => tool.name)).toEqual(['list_worktrees', 'wipe_worktree']);
  });

  it('a person who declines in their client: nothing runs, nothing is wiped', async () => {
    const { ctx, wiped } = context('decline');
    const answer = await runWrite(ctx, wipeWorktreeTool, { projectId: PROJECT, treeId: TREE, mode: 'discard' });
    expect(answer).toMatchObject({ done: false, declined: true });
    expect(wiped).toEqual([]);
  });

  it('the canonical repository has no tree id: a call naming it by path or name is refused by the schema', () => {
    for (const treeId of ['canonical', 'main', '/data/projects/p1']) {
      expect(wipeWorktreeTool.input.safeParse({ projectId: PROJECT, treeId }).success).toBe(false);
    }
    expect(wipeWorktreeTool.input.safeParse({ projectId: PROJECT, treeId: TREE, mode: 'save' }).success).toBe(true);
    expect(wipeWorktreeTool.input.safeParse({ projectId: PROJECT, treeId: TREE, mode: 'nuke' }).success).toBe(false);
  });
});
