/**
 * `run_on_machine` with no folder, on a machine whose tool calls need one it does not have (an AutoHUB agent): at Full
 * it runs as a shell and says so (2026-11-28: a Claude Code session's `hostname` on two agents was refused twice);
 * below Full it stays a tool call, and the machine's refusal says what to give.
 */
import { describe, expect, it } from 'vitest';
import type { AgentToolContext } from '../types.ts';
import { runOnMachineTool, type MachinesPort, type MachineView } from './index.ts';

const context = { session: { id: 's1', projectId: 'p1' } } as unknown as AgentToolContext;

function portWith(
  level: 'direct' | 'full',
  folder: string | null = null,
): MachinesPort & Required<Pick<MachinesPort, 'run'>> {
  const machine = {
    machineId: 'hub-1',
    name: 'debian',
    level,
    folder,
    modes: ['tools', 'shell'],
    toolsNeedFolder: true,
    noToolsBecause: null,
  } as unknown as MachineView;
  return {
    list: () => Promise.resolve({ visible: [machine], notVisible: 0 }),
    run: () => Promise.resolve({ ok: true, value: { exitCode: 0, output: 'debian\n' } }) as never,
  };
}

const prepared = async (port: MachinesPort & Required<Pick<MachinesPort, 'run'>>, input: object) => {
  const tool = runOnMachineTool(port);
  if (tool.prepare === undefined) throw new Error('run_on_machine has no prepare');
  return tool.prepare(context, { machineId: 'hub-1', command: 'hostname', ...input });
};

describe('run_on_machine with no folder', () => {
  it('runs as a shell at Full, and says why', async () => {
    expect(await prepared(portWith('full'), {})).toMatchObject({
      shell: true,
      asShellBecause: 'no folder was given, and this machine has none for a tool call',
    });
  });

  it('stays a tool call below Full, with a folder given, or on a machine with a folder of its own', async () => {
    expect(await prepared(portWith('direct'), {})).not.toHaveProperty('shell');
    expect(await prepared(portWith('full'), { folder: '/srv' })).not.toHaveProperty('shell');
    expect(await prepared(portWith('full', '/home/alex'), {})).not.toHaveProperty('shell');
  });
});
