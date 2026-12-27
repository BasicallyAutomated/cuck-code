/**
 * Accounts phase 5a: the assignment API (src/api/contract/machines.ts › listMachineHolders, assignMachine,
 * unassignMachine, listPersonMachines) on the real routes (SQLite), with the first person, Cy (a second admin) and Bea
 * (not an admin):
 *
 *  - Bea gets 403 on every one of the four, whatever the machine (an unknown one too: nothing leaks), and nothing is
 *    assigned by her asking;
 *  - an admin lists a machine's holders, assigns Bea by hand (`manual`, assigned by them), reads Bea's machines, and
 *    unassigns her; her machine list follows each step;
 *  - an unknown machine or person is `not_found` to an admin; a body that names more than the person is refused.
 */
import type { LightMyRequestResponse } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { MachineHolders, MachinesData, PersonMachines } from '../../../src/api/contract/index.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { addPerson, personHeaders } from '../../test/people.ts';
import { LOCAL_ORG_ID } from '../auth/local.ts';
import type { MachinesTables } from './repo.ts';

type Who = 'owner' | 'cy' | 'bea';
const MACHINE = 'm_assign_api_desk';

describe('the machine assignment API (accounts phase 5)', () => {
  let t: TestServer;
  let cy: string;
  let bea: string;

  const as = (who: Who, method: string, url: string, body?: unknown): Promise<LightMyRequestResponse> =>
    t.request(method, url, {
      ...(who === 'owner' ? { token: t.local.accessToken } : { headers: personHeaders(who === 'cy' ? cy : bea) }),
      ...(body === undefined ? {} : { body }),
    });
  const codeOf = (response: LightMyRequestResponse): string => response.json<{ error: { code: string } }>().error.code;
  const beaSees = async (): Promise<string[]> =>
    (await as('bea', 'GET', '/v1/machines')).json<MachinesData>().machines.map((entry) => entry.id);
  const rows = async () =>
    t.built.services.db.$extendTables<MachinesTables>().selectFrom('machine_assignments').selectAll().execute();

  beforeAll(async () => {
    t = await testServer();
    const now = t.now();
    await t.built.services.db
      .$extendTables<MachinesTables>()
      .insertInto('machines')
      .values({
        id: MACHINE,
        owner_id: t.local.userId,
        name: 'Desk',
        public_key: null,
        os: 'linux',
        arch: 'x64',
        tool_host_version: '1',
        protocol: '1.5',
        tools: '[]',
        sandboxes: false,
        gpu: false,
        enforcement: null,
        fingerprint: 'd'.repeat(64),
        is_hub_host: false,
        worker_enabled: true,
        ceiling: 'direct',
        paired_at: now,
        connected_at: null,
        last_seen_at: now,
        revoked_at: null,
      })
      .execute();
    cy = await addPerson(t.handle.db, { name: 'Cy', orgs: [{ orgId: LOCAL_ORG_ID, role: 'owner' }], admin: true });
    bea = await addPerson(t.handle.db, { name: 'Bea', orgs: [{ orgId: LOCAL_ORG_ID, role: 'member' }] });
  });
  afterAll(async () => t.close());

  it('Bea gets 403 on all four, for a real machine and an unknown one, and nothing is assigned', async () => {
    for (const machineId of [MACHINE, 'm_nobody_has_this']) {
      const statuses = [
        (await as('bea', 'GET', `/v1/machines/${machineId}/holders`)).statusCode,
        (await as('bea', 'POST', `/v1/machines/${machineId}/holders`, { userId: bea })).statusCode,
        (await as('bea', 'DELETE', `/v1/machines/${machineId}/holders/${bea}`)).statusCode,
      ];
      expect(statuses).toEqual([403, 403, 403]);
    }
    const mine = await as('bea', 'GET', `/v1/machines/people/${bea}`);
    expect(mine.statusCode).toBe(403);
    expect(codeOf(mine)).toBe('forbidden');
    expect(await rows()).toEqual([]);
    expect(await beaSees()).toEqual([]);
  });

  it('an admin assigns Bea by hand, reads it back two ways, and unassigns her; her list follows', async () => {
    const empty = await as('cy', 'GET', `/v1/machines/${MACHINE}/holders`);
    expect(empty.statusCode, empty.body).toBe(200);
    expect(empty.json<MachineHolders>()).toEqual({ machineId: MACHINE, holders: [] });

    const assigned = await as('cy', 'POST', `/v1/machines/${MACHINE}/holders`, { userId: bea });
    expect(assigned.statusCode, assigned.body).toBe(200);
    expect(assigned.json<MachineHolders>()).toMatchObject({
      machineId: MACHINE,
      holders: [{ userId: bea, origin: 'manual', assignedBy: cy }],
    });
    expect(await beaSees()).toEqual([MACHINE]);
    const hers = await as('owner', 'GET', `/v1/machines/people/${bea}`);
    expect(hers.statusCode, hers.body).toBe(200);
    expect(hers.json<PersonMachines>()).toMatchObject({
      userId: bea,
      machines: [{ machineId: MACHINE, name: 'Desk', origin: 'manual' }],
    });
    // Assigning again keeps one row.
    expect((await as('owner', 'POST', `/v1/machines/${MACHINE}/holders`, { userId: bea })).statusCode).toBe(200);
    expect(await rows()).toHaveLength(1);

    const gone = await as('cy', 'DELETE', `/v1/machines/${MACHINE}/holders/${bea}`);
    expect(gone.statusCode, gone.body).toBe(200);
    expect(gone.json<MachineHolders>().holders).toEqual([]);
    expect(await beaSees()).toEqual([]);
    expect((await as('cy', 'GET', `/v1/machines/people/${bea}`)).json<PersonMachines>().machines).toEqual([]);
  });

  it('an unknown machine or person is not_found to an admin; a body naming more than the person is refused', async () => {
    const unknownMachine = [
      await as('cy', 'GET', '/v1/machines/m_nobody_has_this/holders'),
      await as('cy', 'POST', '/v1/machines/m_nobody_has_this/holders', { userId: bea }),
      await as('cy', 'DELETE', `/v1/machines/m_nobody_has_this/holders/${bea}`),
    ];
    expect(unknownMachine.map((response) => response.statusCode)).toEqual([404, 404, 404]);
    const nobody = '00000000-0000-4000-8000-0000000000ff';
    const unknownPerson = [
      await as('cy', 'POST', `/v1/machines/${MACHINE}/holders`, { userId: nobody }),
      await as('cy', 'DELETE', `/v1/machines/${MACHINE}/holders/${nobody}`),
      await as('cy', 'GET', `/v1/machines/people/${nobody}`),
    ];
    expect(unknownPerson.map((response) => response.statusCode)).toEqual([404, 404, 404]);
    const extra = await as('cy', 'POST', `/v1/machines/${MACHINE}/holders`, { userId: bea, origin: 'stockyard' });
    expect(extra.statusCode).toBe(400);
    expect(await rows()).toEqual([]);
  });
});
