/**
 * One host reached by SSH and by its AutoHUB agent is ONE machine (2026-12-02: 'buildbox (SSH)' and 'buildhost',
 * both 10.20.12.141, made agents pick): list_machines shows one entry naming both roads, SSH first; run_on_machine on
 * either id runs over SSH, and over the hub when SSH cannot reach the machine. Stand-ins for the machines service and
 * the commands; the port is the real one.
 */
import { describe, expect, it } from 'vitest';
import type { AgentSession } from '../../../packages/agent-runtime/src/types.ts';
import type { MachineCommands } from './commands.ts';
import { MachineRefusal, type MachinesService } from './service.ts';
import { machinesToolPort } from './tool-port.ts';

const record = (id: string, name: string) => ({
  machine: {
    id,
    name,
    os: 'linux',
    arch: 'x86_64',
    ownerId: 'u1',
    revokedAt: null,
    workerEnabled: true,
    gpu: false,
    sandboxes: false,
    isHubHost: false,
    lastSeenAt: new Date('2026-12-02T00:00:00Z'),
  },
  level: { level: 'full', reason: 'owner' },
});

function rig(options: { readonly sshUp: boolean; readonly hubAddress?: string }) {
  const ran: string[] = [];
  const service = {
    listWithLevels: () =>
      Promise.resolve([record('ssh-1', 'buildbox (SSH)'), record('hub-1', 'buildhost'), record('w-1', 'other')]),
    ssh: {
      record: (id: string) =>
        Promise.resolve(id === 'ssh-1' ? { folder: '/home/alex', host: '10.20.12.141', port: 22 } : null),
      online: () => options.sshUp,
      reachability: () => Promise.resolve({ online: options.sshUp, reason: options.sshUp ? null : 'unreachable' }),
    },
    isConnected: (id: string) => id !== 'w-1',
  } as unknown as MachinesService;
  const commands = {
    run: (_actor: unknown, machineId: string, request: { command: string }) => {
      ran.push(machineId);
      if (machineId === 'ssh-1' && !options.sshUp)
        return Promise.reject(new MachineRefusal('offline', 'buildbox (SSH) did not answer over SSH.'));
      return Promise.resolve({
        road: machineId === 'ssh-1' ? 'ssh' : 'relay',
        leaseId: 'l',
        ran: true,
        exitCode: 0,
        output: `${request.command} on ${machineId}`,
        truncated: false,
        ms: 1,
        error: null,
      });
    },
  } as unknown as MachineCommands;
  const hubOf = (id: string) =>
    id === 'hub-1'
      ? { routes: ['relay', 'ssh'] as const, hostname: 'buildbox', addresses: [options.hubAddress ?? '10.20.12.141'] }
      : undefined;
  const port = machinesToolPort(service, 'u1', commands, hubOf);
  return { port, ran };
}

const session = { id: 's1', projectId: 'p1' } as unknown as AgentSession;

describe('an SSH machine and an AutoHUB agent on the same host', () => {
  it('list_machines shows one entry with both roads, SSH first', async () => {
    const { port } = rig({ sshUp: true });
    const { visible } = await port.list(session);
    expect(visible.map((view) => view.machineId)).toEqual(['ssh-1', 'w-1']);
    expect(visible[0]?.routes).toEqual([
      { machineId: 'ssh-1', reachedBy: 'ssh', connected: true },
      { machineId: 'hub-1', reachedBy: 'autohub', connected: true },
    ]);
    expect(visible[1]?.routes).toBeUndefined();
  });

  it('run_on_machine on either id runs over SSH', async () => {
    const { port, ran } = rig({ sshUp: true });
    for (const machineId of ['ssh-1', 'hub-1']) {
      const answer = await port.run?.(session, { machineId, command: 'hostname', shell: true });
      expect(answer).toMatchObject({ ok: true, value: { reachedBy: 'ssh', output: 'hostname on ssh-1' } });
    }
    expect(ran).toEqual(['ssh-1', 'ssh-1']);
  });

  it('falls back to the hub when SSH cannot reach the machine', async () => {
    const { port, ran } = rig({ sshUp: false });
    const answer = await port.run?.(session, { machineId: 'ssh-1', command: 'hostname', shell: true });
    expect(answer).toMatchObject({ ok: true, value: { reachedBy: 'autohub', output: 'hostname on hub-1' } });
    expect(ran).toEqual(['ssh-1', 'hub-1']);
  });

  it('negative control: another host’s agent stays its own entry, and runs only where asked', async () => {
    const { port, ran } = rig({ sshUp: false, hubAddress: '10.20.12.99' });
    const { visible } = await port.list(session);
    expect(visible.map((view) => view.machineId)).toEqual(['ssh-1', 'hub-1', 'w-1']);
    const answer = await port.run?.(session, { machineId: 'ssh-1', command: 'hostname', shell: true });
    expect(answer).toMatchObject({ ok: false, reason: 'refused' });
    expect(ran).toEqual(['ssh-1']);
  });
});
