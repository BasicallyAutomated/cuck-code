/**
 * A machine turned off for a session (2026-11-26, after an agent dumped a test build onto the living-room Pi:
 *; ../sessions/limits.ts):
 * the machines tools never list it as usable, name it as off, and refuse to run on it, open its files or copy to it —
 * before any command reaches it. Without the setting (the negative control) both machines are usable.
 */
import { describe, expect, it } from 'vitest';
import { machinesToolPort } from './tool-port.ts';
import type { MachinesService } from './service.ts';
import type { MachineCommands } from './commands.ts';
import type { AgentSession } from '../../../packages/agent-runtime/src/types.ts';

const machineOf = (id: string, name: string) => ({
  id,
  name,
  ownerId: 'u1',
  revokedAt: null,
  os: 'linux',
  arch: 'x64',
  workerEnabled: true,
  gpu: null,
  lastSeenAt: new Date(0),
  sandboxes: false,
});

const service = {
  listWithLevels: () =>
    Promise.resolve([
      { machine: machineOf('m-desk', 'Desk'), level: { level: 'full' } },
      { machine: machineOf('m-pi', 'Smallpi'), level: { level: 'full' } },
    ]),
  isConnected: () => true,
  ssh: undefined,
} as unknown as MachinesService;

function commandsRecording() {
  const ran: string[] = [];
  const commands = {
    run: (_actor: unknown, machineId: string) => {
      ran.push(machineId);
      return Promise.resolve({ ran: true, exitCode: 0, output: 'ok', truncated: false, ms: 1 });
    },
    openHost: (_actor: unknown, machineId: string) => {
      ran.push(`files:${machineId}`);
      return Promise.reject(new Error('not in this test'));
    },
  } as unknown as MachineCommands;
  return { commands, ran };
}

const session = { id: 's-1', parentId: null } as unknown as AgentSession;

describe('machines turned off for a session', () => {
  it('are named as off, not listed as usable, and every machine tool refuses them before running', async () => {
    const { commands, ran } = commandsRecording();
    const port = machinesToolPort(service, 'u1', commands, undefined, {
      offFor: (asked) => Promise.resolve(new Set(asked.id === 's-1' ? ['m-pi'] : [])),
    });
    const listed = await port.list(session);
    expect(listed.visible.map((machine) => machine.machineId)).toEqual(['m-desk']);
    expect(listed.offForSession).toEqual([{ machineId: 'm-pi', name: 'Smallpi' }]);

    const refused = await port.run?.(session, { machineId: 'm-pi', command: 'uname -a', folder: '/tmp' });
    expect(refused).toMatchObject({ ok: false, reason: 'refused' });
    expect(refused?.ok === false ? refused.message : '').toContain('turned off for this session');
    const files = await port.files?.(
      session,
      { kind: 'machine', machineId: 'm-pi', path: '/tmp/x', write: true },
      { signal: new AbortController().signal },
    );
    expect(files).toMatchObject({ ok: false, reason: 'refused' });
    const copied = await port.copyDirect?.(
      session,
      { fromMachineId: 'm-desk', fromPath: '/a', toMachineId: 'm-pi', toPath: '/b', excludes: [] },
      { signal: new AbortController().signal },
    );
    expect(copied).toMatchObject({ ok: false });
    expect(ran).toEqual([]);

    const allowed = await port.run?.(session, { machineId: 'm-desk', command: 'true', folder: '/tmp' });
    expect(allowed).toMatchObject({ ok: true });
    expect(ran).toEqual(['m-desk']);
  });

  it('without the setting, every machine is usable (the negative control)', async () => {
    const { commands, ran } = commandsRecording();
    const port = machinesToolPort(service, 'u1', commands);
    const listed = await port.list(session);
    expect(listed.visible.map((machine) => machine.machineId)).toEqual(['m-desk', 'm-pi']);
    expect(listed.offForSession).toEqual([]);
    expect(await port.run?.(session, { machineId: 'm-pi', command: 'true', folder: '/tmp' })).toMatchObject({
      ok: true,
    });
    expect(ran).toEqual(['m-pi']);
  });
});
