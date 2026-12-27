/**
 * Devices contract, the schema half (machines 0008, lanes 0001, mcp-servers 0002): the working-tree registry keeps a
 * tree's device and location consistent, one live tree per folder on a device (a wiped row frees it), one live tree per
 * lane, and a wiped row carries its time; the device queue holds one open operation per tree; MCP credentials keep one
 * secret per name and one token row per owner, with the owner's column set. Every rule has its refused case.
 */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { CodeProject } from '../../../src/api/contract/index.ts';
import { LOCAL_USER_ID } from '../../core/auth/principal.ts';
import { testServer, type TestServer } from '../../test/harness.ts';

const SHA = 'a'.repeat(40);

describe('devices contract: the worktree registry, the device queue, lanes and MCP credentials (schema)', () => {
  let t: TestServer;
  let root: string;
  let projectId: string;
  const machineId = 'machine-studio';

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), 'worktrees-schema-'));
    t = await testServer({ PROJECTS_ROOT: root });
    const response = await t.request('POST', '/v1/code/projects', {
      token: t.local.accessToken,
      body: { name: 'NestedGame', source: { kind: 'empty' } },
    });
    projectId = response.json<CodeProject>().id;
    await sql`insert into machines (id, owner_id, name, os, arch, tool_host_version, protocol, fingerprint)
      values (${machineId}, ${LOCAL_USER_ID}, ${'studio'}, ${'windows'}, ${'x64'}, ${'1.5.0'}, ${'1.5'}, ${'fp'})`.execute(
      t.handle.db,
    );
  });
  afterAll(async () => {
    await t.close();
    await rm(root, { recursive: true, force: true });
  });

  interface Tree {
    readonly id?: string;
    readonly machine?: string | null;
    readonly location?: string;
    readonly path?: string;
    readonly status?: string;
    readonly wipedAt?: string | null;
    readonly purpose?: string;
    readonly laneId?: string | null;
  }
  const tree = (row: Tree = {}) => {
    const id = row.id ?? randomUUID();
    return sql`insert into code_worktrees
        (id, project_id, machine_id, location, path, branch, base_commit, purpose, lane_id, status, wiped_at)
      values (${id}, ${projectId}, ${row.machine === undefined ? machineId : row.machine},
        ${row.location ?? 'device'}, ${row.path ?? 'C:/trees/NestedGame Sandbox/feat_x'}, ${'feat/x'}, ${SHA},
        ${row.purpose ?? 'manual'}, ${row.laneId ?? null}, ${row.status ?? 'active'}, ${row.wipedAt ?? null})`
      .execute(t.handle.db)
      .then(() => id);
  };

  it('keeps a tree’s device and location consistent, and a wiped row carries its time', async () => {
    await tree({ machine: null, location: 'hub', path: '/data/worktrees/p/feat_a' });
    await tree({ path: 'C:/trees/one' });
    await expect(tree({ machine: null, location: 'device', path: '/x/1' })).rejects.toThrow(/constraint/i);
    await expect(tree({ location: 'hub', path: '/x/2' })).rejects.toThrow(/constraint/i);
    await expect(tree({ status: 'wiped', path: '/x/3' })).rejects.toThrow(/constraint/i);
    await expect(tree({ purpose: 'other', path: '/x/4' })).rejects.toThrow(/constraint/i);
  });

  it('holds one live tree per folder on a device; a wiped row frees the folder; another device may use the same path', async () => {
    const first = await tree({ path: '/home/me/trees/NestedGame Sandbox' });
    await expect(tree({ path: '/home/me/trees/NestedGame Sandbox' })).rejects.toThrow(/unique/i);
    await tree({ machine: null, location: 'hub', path: '/home/me/trees/NestedGame Sandbox' });
    await sql`update code_worktrees set status = 'wiped', wiped_at = ${new Date().toISOString()} where id = ${first}`.execute(
      t.handle.db,
    );
    await tree({ path: '/home/me/trees/NestedGame Sandbox' });
  });

  it('holds one open device operation per tree, and one live tree per lane', async () => {
    const treeId = await tree({ path: '/q/1' });
    const op = (status = 'queued', kind = 'wipe') =>
      sql`insert into device_operations (machine_id, tree_id, kind, mode, status)
        values (${machineId}, ${treeId}, ${kind}, ${'save'}, ${status})`.execute(t.handle.db);
    await op();
    await expect(op()).rejects.toThrow(/unique/i);
    await op('done'); // a finished operation is history, not open
    await expect(op('queued', 'delete')).rejects.toThrow(/constraint/i);

    await sql`insert into cuck_lanes (id, project_id, title, branch, base, base_commit, tree_path, mode, status,
        created_at, updated_at)
      values (${'lane-1'}, ${projectId}, ${'Lights'}, ${'lane/lights'}, ${'main'}, ${SHA}, ${'/t/lane'}, ${'auto'},
        ${'active'}, ${new Date().toISOString()}, ${new Date().toISOString()})`.execute(t.handle.db);
    await tree({ laneId: 'lane-1', purpose: 'lane', path: '/l/1' });
    await expect(tree({ laneId: 'lane-1', purpose: 'lane', path: '/l/2' })).rejects.toThrow(/unique/i);
  });

  it('keeps MCP credentials: one secret per name, one token row per owner with its column set', async () => {
    const serverId = randomUUID();
    const now = new Date().toISOString();
    await sql`insert into code_mcp_servers (id, level, owner_id, name, title, transport, url, created_at, updated_at)
      values (${serverId}, ${'personal'}, ${LOCAL_USER_ID}, ${'tracker'}, ${'Tracker'}, ${'http'},
        ${'https://mcp.example.com'}, ${now}, ${now})`.execute(t.handle.db);
    const columns = await sql<{ env: unknown; headers: unknown }>`
      select env, headers from code_mcp_servers where id = ${serverId}`.execute(t.handle.db);
    expect(columns.rows[0]).toEqual({ env: [], headers: [] }); // jsonb columns read back parsed

    const secret = () =>
      sql`insert into code_mcp_secrets (server_id, name, sealed) values (${serverId}, ${'API_TOKEN'}, ${'v1.x.y'})`.execute(
        t.handle.db,
      );
    await secret();
    await expect(secret()).rejects.toThrow(/unique/i);

    const token = (ownerKind: string, userId: string | null) =>
      sql`insert into code_mcp_oauth_tokens (server_id, owner_kind, user_id, status)
        values (${serverId}, ${ownerKind}, ${userId}, ${'connected'})`.execute(t.handle.db);
    await token('person', LOCAL_USER_ID);
    await expect(token('person', LOCAL_USER_ID)).rejects.toThrow(/unique/i);
    await expect(token('person', null)).rejects.toThrow(/constraint/i);
    await expect(token('org', LOCAL_USER_ID)).rejects.toThrow(/constraint/i);
  });
});
