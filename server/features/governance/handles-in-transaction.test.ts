/**
 * The 2026-11-25 audit (the `publish_build` freeze): a function handed the caller's handle runs every query on it.
 * The project data trail read the organisation's blocks, and setting a project's blocks wrote them, on the app's own
 * handle: inside a transaction on SQLite's one connection that waits for itself (the connection guard refuses it now).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { transaction } from '../../core/db/tenancy.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { localPrincipal } from '../auth/local.ts';
import { projectDataTrail, setProjectBlocks } from './service.ts';

describe('governance on the caller’s handle (inside a transaction)', () => {
  let t: TestServer;
  let projectId = '';
  beforeAll(async () => {
    t = await testServer();
    const created = await t.request('POST', '/v1/code/projects', { body: { name: 'Gov', source: { kind: 'empty' } } });
    projectId = created.json<{ id: string }>().id;
  });
  afterAll(async () => {
    await t.close();
  });

  it('reads the data trail and sets the project’s blocks inside one transaction', async () => {
    const principal = await localPrincipal(t.handle.db, new Date());
    const services = t.built.services;
    const read = await transaction(t.handle.db, (trx) => projectDataTrail(trx, services, principal, projectId));
    expect(read.projectBlocks).toEqual([]);
    const set = await transaction(t.handle.db, (trx) =>
      setProjectBlocks(trx, services, principal, projectId, { blocks: [{ kind: 'domain', value: 'example.com' }] }),
    );
    expect(set.projectBlocks.map((block) => block.value)).toEqual(['example.com']);
  });
});
