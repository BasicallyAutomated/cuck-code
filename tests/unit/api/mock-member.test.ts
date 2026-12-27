/**
 * The mock's member (accounts phase 5, `?mock=getSession:member`): the mock acts as Alan, signed in and not one of this
 * app's admins, as the engine answers such a person: GET /v1/machines lists only the machine assigned to them (with none
 * of an admin's controls, the rest counted as hidden), and the board and who holds what are refused (403). Without it
 * the mock is its admin as before, with the sample assignments (small-pi Alan's by hand, the kiosk Grace's through
 * Stockyard) and agents from two paired hubs.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { createInProcessApiClient, type ApiClientHandle } from '../../../src/api/index.ts';
import { SMALL_PI, KIOSK } from '../../../src/mocks/machines.mock.ts';
import { MOCK_HUBS } from '../../../src/mocks/organizations.mock.ts';
import { parseMockScenario } from '../../../src/mocks/scenario.ts';

const handles: ApiClientHandle[] = [];
afterEach(() => {
  for (const handle of handles.splice(0)) handle.dispose();
});

function client(mock: string) {
  const handle = createInProcessApiClient({
    scenario: parseMockScenario(mock).scenario,
    seed: 1,
    deltaSink: () => undefined,
    latencyScale: 0,
  });
  handles.push(handle);
  return handle.client;
}

const codeOf = (promise: Promise<unknown>): Promise<string> =>
  promise.then(
    () => 'answered',
    (error: unknown) => (error as { readonly body?: { readonly code?: string } }).body?.code ?? String(error),
  );

describe('the mock as its member (getSession:member)', () => {
  it('parses as a variant of the grammar, and acts as Alan, who is not an admin', async () => {
    expect(parseMockScenario('getSession:member')).toEqual({
      scenario: { global: null, endpoints: { getSession: { variant: 'member' } } },
      ignored: [],
    });
    const session = await client('getSession:member').getSession();
    expect(session?.user).toMatchObject({ id: 'user-alan', displayName: 'Alan Turing', admin: false });
  });

  it('lists only the machine assigned to them, with none of an admin’s controls; the rest hidden', async () => {
    const api = client('getSession:member');
    const admin = await client('').listMachines();
    const theirs = await api.listMachines();
    expect(theirs.machines.map((machine) => machine.name)).toEqual([SMALL_PI.name]);
    expect(theirs.machines[0]).toMatchObject({ canManage: false, mine: false, leases: [] });
    expect(theirs.machines[0]?.deviceId).toBeUndefined();
    expect(theirs.devices).toEqual([]);
    expect(theirs.hidden).toBe(admin.hidden + admin.machines.length - 1);
  });

  it('is refused the board and who holds what (403)', async () => {
    const api = client('getSession:member');
    expect(await codeOf(api.getFleet())).toBe('forbidden');
    expect(await codeOf(api.listMachineHolders(SMALL_PI.id))).toBe('forbidden');
    expect(await codeOf(api.assignMachine(SMALL_PI.id, { userId: 'user-alan' }))).toBe('forbidden');
    expect(await codeOf(api.unassignMachine(SMALL_PI.id, 'user-alan'))).toBe('forbidden');
    expect(await codeOf(api.listPersonMachines('user-alan'))).toBe('forbidden');
  });
});

describe('the mock as its admin (as before)', () => {
  it('answers the board, every machine, and the sample assignments', async () => {
    const api = client('');
    expect((await api.getSession())?.user.admin).toBe(true);
    expect(await codeOf(api.getFleet())).toBe('answered');
    const all = await api.listMachines();
    expect(all.machines.length).toBeGreaterThan(1);
    expect((await api.listMachineHolders(SMALL_PI.id)).holders).toEqual([
      expect.objectContaining({ userId: 'user-alan', origin: 'manual' }),
    ]);
    expect((await api.listMachineHolders(KIOSK.id)).holders).toEqual([
      expect.objectContaining({
        userId: 'user-grace',
        origin: 'stockyard',
        assignedBy: `stockyard:${MOCK_HUBS.first.linkId}`,
      }),
    ]);
    expect((await api.listPersonMachines('user-alan')).machines.map((machine) => machine.name)).toEqual([
      SMALL_PI.name,
    ]);
  });

  it('holds agents from two paired hubs, one in each hub’s business', async () => {
    const agents = (await client('').listMachines()).machines.flatMap((machine) =>
      machine.hub === undefined ? [] : [machine.hub],
    );
    expect(new Set(agents.map((hub) => hub.linkId))).toEqual(
      new Set([MOCK_HUBS.first.linkId, MOCK_HUBS.second.linkId]),
    );
    expect(agents.map((hub) => hub.businessName).filter((name) => name != null)).toEqual(
      expect.arrayContaining(['Home Lab Ops', 'Harbor Works Yard']),
    );
  });
});
