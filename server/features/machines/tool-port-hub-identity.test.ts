/**
 * A machine reached through AutoHUB shows the hostname and LAN addresses the hub told the app, not "localhost" with
 * "IPs unknown" (owner's agent, 2026-11-24: a paired machine named "localhost" was another box at 10.20.1.142).
 * A hub that says nothing leaves them absent (unknown, never "none").
 */
import { describe, expect, it } from 'vitest';
import { machinesToolPort } from './tool-port.ts';
import type { MachinesService } from './service.ts';

const machine = {
  id: 'hub-1',
  name: 'localhost',
  ownerId: 'u1',
  revokedAt: null,
  os: 'linux',
  arch: 'agent',
  workerEnabled: true,
  gpu: null,
  lastSeenAt: new Date(0),
  sandboxes: false,
};

const service = {
  listWithLevels: () => Promise.resolve([{ machine, level: { level: 'full' } }]),
  isConnected: () => true,
  ssh: undefined,
} as unknown as MachinesService;

const facts = { routes: ['relay' as const] };

describe('hub-reached machine identity', () => {
  it('shows the hostname and addresses the hub told', async () => {
    const port = machinesToolPort(service, 'u1', undefined, () => ({
      ...facts,
      hostname: 'pi-den',
      addresses: ['10.20.1.142'],
    }));
    const { visible } = await port.list({} as never);
    expect(visible[0]).toMatchObject({ hostname: 'pi-den', addresses: ['10.20.1.142'], reachedBy: 'autohub' });
    expect(visible[0]?.displayName).toContain('pi-den');
  });

  it('a hub that says nothing leaves the addresses empty', async () => {
    const port = machinesToolPort(service, 'u1', undefined, () => facts);
    const { visible } = await port.list({} as never);
    expect(visible[0]?.addresses).toEqual([]);
    expect(visible[0]?.hostname).toBe('localhost');
  });
});
