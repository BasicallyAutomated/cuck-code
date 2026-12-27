/**
 * Accounts phase 5a: adding a machine, the Accept workers switch and the fleet board are this app's admins'. A machine a
 * person who is not an admin added would be no one's to see until an admin assigned it; Accept workers off stops every
 * worker and ends every lease; the board names and steers every machine. On the real routes (SQLite), as Bea (not an
 * admin) every one answers 403 with the reason and changes nothing (no pairing code, no SSH key, no probe, the gateway
 * still accepting); the first person and a second admin (Cy) are answered as before.
 */
import type { LightMyRequestResponse } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { WorkerGateway } from '../../../src/api/contract/index.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { addPerson, personHeaders } from '../../test/people.ts';
import { LOCAL_ORG_ID } from '../auth/local.ts';
import { FLEET_ADMINS_ONLY } from '../fleet/module.ts';
import { ADD_MACHINES_ADMINS_ONLY, GATEWAY_ADMINS_ONLY } from './module.ts';
import type { MachinesTables } from './repo.ts';

type Who = 'owner' | 'cy' | 'bea';

const DRAFT = {
  host: '127.0.0.1',
  port: 1,
  username: 'nobody',
  credential: { kind: 'key', privateKey: 'not a key' },
  hostKey: 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIHnot+a+real+key',
  folder: '/srv/work',
} as const;

describe('adding machines, Accept workers and the fleet board are an admin’s (accounts phase 5)', () => {
  let t: TestServer;
  let cy: string;
  let bea: string;

  const as = (who: Who, method: string, url: string, body?: unknown): Promise<LightMyRequestResponse> =>
    t.request(method, url, {
      ...(who === 'owner' ? { token: t.local.accessToken } : { headers: personHeaders(who === 'cy' ? cy : bea) }),
      ...(body === undefined ? {} : { body }),
    });
  const errorOf = (response: LightMyRequestResponse) =>
    response.json<{ error: { code: string; message: string } }>().error;
  const codes = async () =>
    t.built.services.db.$extendTables<MachinesTables>().selectFrom('machine_pairing_codes').selectAll().execute();

  beforeAll(async () => {
    t = await testServer();
    cy = await addPerson(t.handle.db, { name: 'Cy', orgs: [{ orgId: LOCAL_ORG_ID, role: 'owner' }], admin: true });
    bea = await addPerson(t.handle.db, { name: 'Bea', orgs: [{ orgId: LOCAL_ORG_ID, role: 'owner' }] });
  });
  afterAll(async () => t.close());

  it('Bea is refused every way of adding a machine, with the reason, and nothing is made', async () => {
    const refused = [
      await as('bea', 'POST', '/v1/machines/pairing-codes'),
      await as('bea', 'POST', '/v1/machines/ssh/keys'),
      await as('bea', 'POST', '/v1/machines/ssh/host-keys', { host: '127.0.0.1', port: 1 }),
      await as('bea', 'POST', '/v1/machines/ssh/test', DRAFT),
      await as('bea', 'POST', '/v1/machines/ssh', { ...DRAFT, name: 'Bea’s box', ceiling: 'direct' }),
    ];
    for (const response of refused) {
      expect(response.statusCode, response.body).toBe(403);
      expect(errorOf(response)).toMatchObject({ code: 'forbidden', message: ADD_MACHINES_ADMINS_ONLY });
    }
    expect(await codes()).toEqual([]);
    const machines = await t.built.services.db
      .$extendTables<MachinesTables>()
      .selectFrom('machines')
      .select('id')
      .execute();
    expect(machines).toEqual([]);
  });

  it('Bea may not turn Accept workers off; the gateway still accepts', async () => {
    const before = (await as('owner', 'GET', '/v1/worker-gateway')).json<WorkerGateway>().acceptWorkers;
    const refused = await as('bea', 'PATCH', '/v1/worker-gateway', { acceptWorkers: !before });
    expect(refused.statusCode).toBe(403);
    expect(errorOf(refused).message).toBe(GATEWAY_ADMINS_ONLY);
    expect((await as('owner', 'GET', '/v1/worker-gateway')).json<WorkerGateway>().acceptWorkers).toBe(before);
    // Reading it stays anyone's (it names no machine).
    expect((await as('bea', 'GET', '/v1/worker-gateway')).statusCode).toBe(200);
  });

  it('the fleet board is refused Bea; the admins read it', async () => {
    const refused = await as('bea', 'GET', '/v1/fleet');
    expect(refused.statusCode).toBe(403);
    expect(errorOf(refused).message).toBe(FLEET_ADMINS_ONLY);
    expect((await as('bea', 'GET', '/v1/fleet/policy')).statusCode).toBe(403);
    for (const who of ['owner', 'cy'] as const) {
      const board = await as(who, 'GET', '/v1/fleet');
      expect(board.statusCode, board.body).toBe(200);
    }
  });

  it('the first person and a second admin add machines as before', async () => {
    for (const who of ['owner', 'cy'] as const) {
      const code = await as(who, 'POST', '/v1/machines/pairing-codes');
      expect(code.statusCode, code.body).toBe(200);
      expect((await as(who, 'POST', '/v1/machines/ssh/keys')).statusCode).toBe(200);
    }
    expect((await codes()).map((row) => row.owner_id).sort()).toEqual([t.local.userId, cy].sort());
    const kept = (await as('cy', 'GET', '/v1/worker-gateway')).json<WorkerGateway>().acceptWorkers;
    expect((await as('cy', 'PATCH', '/v1/worker-gateway', { acceptWorkers: kept })).statusCode).toBe(200);
  });
});
