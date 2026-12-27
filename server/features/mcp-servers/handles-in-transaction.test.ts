/**
 * The 2026-11-25 audit (the `publish_build` freeze): a hub-level MCP server was written on the app's own handle while
 * the caller's handle could be a transaction holding SQLite's one connection (a self-wait; the connection guard
 * refuses it now). Every write is on the caller's handle.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { transaction } from '../../core/db/tenancy.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { localPrincipal } from '../auth/local.ts';
import { createServer, deleteServer, updateServer } from './service.ts';

describe('hub MCP servers on the caller’s handle (inside a transaction)', () => {
  let t: TestServer;
  beforeAll(async () => {
    t = await testServer();
  });
  afterAll(async () => {
    await t.close();
  });

  it('creates, changes and deletes a hub entry inside transactions', async () => {
    const principal = await localPrincipal(t.handle.db, new Date());
    const services = t.built.services;
    const created = await transaction(t.handle.db, (trx) =>
      createServer(trx, services, principal, {
        level: 'hub',
        name: 'self-wait-check',
        title: 'Self-wait check',
        transport: 'http',
        url: 'https://mcp.example.com/one',
      }),
    );
    expect(created.level).toBe('hub');
    const changed = await transaction(t.handle.db, (trx) =>
      updateServer(trx, services, principal, created.id, { url: 'https://other.example.com/two' }),
    );
    expect(changed.url).toBe('https://other.example.com/two');
    const gone = await transaction(t.handle.db, (trx) => deleteServer(trx, services, principal, created.id));
    expect(gone.deleted).toBe(true);
  });
});
