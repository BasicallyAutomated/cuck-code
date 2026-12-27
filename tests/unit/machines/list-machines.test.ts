/**
 * `list_machines` (A3.7): offered only when the host gives a machines port; lists what the person may see with the
 * count of the rest; a machine they may not see answers `withheld`, never an empty list.
 */
import { describe, expect, it } from 'vitest';
import { done, fakePorts, scriptedModel } from '../../../packages/agent-runtime/src/testing/index.ts';
import {
  toolset,
  type MachinesPort,
  type MachineView,
} from '../../../packages/agent-runtime/src/tools/machines/index.ts';
import type { AgentToolContext } from '../../../packages/agent-runtime/src/tools/types.ts';
import type { AgentSession } from '../../../packages/agent-runtime/src/types.ts';

const mine: MachineView = {
  machineId: 'm_mine',
  name: 'studio',
  os: 'linux',
  arch: 'x64',
  mine: true,
  connected: true,
  workerEnabled: true,
  level: 'full',
  gpu: false,
  lastSeenAt: '2026-11-13T00:00:00.000Z',
  reachedBy: 'worker',
  folder: null,
  modes: ['tools'],
  toolsNeedFolder: true,
  noToolsBecause: null,
};
const port: MachinesPort = { list: () => Promise.resolve({ visible: [mine], notVisible: 2 }) };
const session: AgentSession = {
  id: 's1',
  projectId: 'p1',
  profile: 'code',
  mode: 'ask',
  parentId: null,
  subagent: null,
  title: 't',
  status: 'idle',
  ledger: { kind: 'session', projectId: 'p1', sessionId: 's1' },
  createdAt: 0,
  updatedAt: 0,
};

function tools(withPort: boolean) {
  const base = fakePorts({ model: scriptedModel([[done('end_turn')]]) });
  const ports = withPort ? { ...base, machines: port } : base;
  return toolset.create({ ports, jsonSchemaOf: () => ({}) });
}

describe('list_machines', () => {
  it('is offered only with a machines port', () => {
    expect(tools(false)).toEqual([]);
    expect(tools(true).map((tool) => tool.name)).toEqual(['list_machines']);
    expect(tools(true)[0]?.readOnly).toBe(true);
  });

  it('lists the visible machines with the count of the rest, and withholds one the person may not see', async () => {
    const tool = tools(true)[0];
    if (tool === undefined) throw new Error('no tool');
    const context = { session } as unknown as AgentToolContext;
    expect(await tool.execute(context, {})).toEqual({
      ok: true,
      value: { machines: [{ ...mine, displayName: 'studio' }], notVisible: 2 },
    });
    expect(await tool.execute(context, { machineId: 'm_mine' })).toEqual({
      ok: true,
      value: { machines: [{ ...mine, displayName: 'studio' }], notVisible: 2 },
    });
    expect(await tool.execute(context, { machineId: 'm_theirs' })).toMatchObject({ ok: false, reason: 'withheld' });
    const valid = tool.input['~standard'].validate({ machineId: 'x' });
    expect('issues' in valid && valid.issues !== undefined).toBe(true);
  });
});

describe('run_on_machine', () => {
  const ssh: MachineView = { ...mine, machineId: 'ssh-nas', name: 'nas', reachedBy: 'ssh', folder: '/srv/projects' };
  const asked: unknown[] = [];
  const running: MachinesPort = {
    list: () => Promise.resolve({ visible: [mine, ssh], notVisible: 0 }),
    run: (_session, input) => {
      asked.push(input);
      return Promise.resolve(
        input.machineId === 'ssh-nas'
          ? {
              ok: true,
              value: { machineName: 'nas', reachedBy: 'ssh', exitCode: 0, output: 'ok\n', truncated: false, ms: 9 },
            }
          : { ok: false, reason: 'withheld', message: 'not one you may see' },
      );
    },
  };
  const make = () => {
    const ports = { ...fakePorts({ model: scriptedModel([[done('end_turn')]]) }), machines: running };
    return toolset.create({ ports, jsonSchemaOf: () => ({}) });
  };

  it('is offered with a port that runs, and is an execute tool the session’s gate asks about', () => {
    const run = make().find((tool) => tool.name === 'run_on_machine');
    expect(run?.readOnly).toBe(false);
    expect(run?.effect).toBe('execute');
    // A port that only lists offers only the read (the control).
    expect(tools(true).map((tool) => tool.name)).toEqual(['list_machines']);
  });

  it('hands the command to the port and answers its output, or its refusal', async () => {
    const run = make().find((tool) => tool.name === 'run_on_machine');
    if (run === undefined) throw new Error('no tool');
    // run_on_machine streams its live output through emitPart (28ce4e62); this test only reads the answer.
    const context = {
      session,
      emitPart: () => undefined,
      signal: new AbortController().signal,
    } as unknown as AgentToolContext;
    expect(
      await run.execute(context, { machineId: 'ssh-nas', command: 'git status', folder: '/srv/projects/a' }),
    ).toMatchObject({
      ok: true,
      value: { machineName: 'nas', reachedBy: 'ssh', output: 'ok\n' },
    });
    expect(asked.at(-1)).toEqual({ machineId: 'ssh-nas', command: 'git status', folder: '/srv/projects/a' });
    expect(await run.execute(context, { machineId: 'm_theirs', command: 'ls' })).toMatchObject({
      ok: false,
      reason: 'withheld',
    });
    const bad = run.input['~standard'].validate({ machineId: 'ssh-nas', command: '' });
    expect('issues' in bad && bad.issues !== undefined).toBe(true);
    const extra = run.input['~standard'].validate({ machineId: 'ssh-nas', command: 'ls', sudo: true });
    expect('issues' in extra && extra.issues !== undefined).toBe(true);
  });

  it('runs Direct on a machine that places no sandboxes where its level allows it, and its card says so', async () => {
    const bare: MachineView = { ...mine, machineId: 'm_bare', sandboxes: false, level: 'full' };
    const boxed: MachineView = { ...mine, machineId: 'm_boxed', sandboxes: true, level: 'full' };
    const low: MachineView = { ...mine, machineId: 'm_low', sandboxes: false, level: 'sandbox' };
    const quiet: MachineView = { ...mine, machineId: 'm_quiet', level: 'full' };
    const port: MachinesPort = {
      list: () => Promise.resolve({ visible: [bare, boxed, low, quiet], notVisible: 0 }),
      run: () => Promise.resolve({ ok: false, reason: 'refused', message: 'no' }),
    };
    const ports = { ...fakePorts({ model: scriptedModel([[done('end_turn')]]) }), machines: port };
    const run = toolset.create({ ports, jsonSchemaOf: () => ({}) }).find((tool) => tool.name === 'run_on_machine');
    if (run?.prepare === undefined) throw new Error('no prepare');
    const context = { session, ports, signal: new AbortController().signal };
    const prepared = async (machineId: string) => {
      const value = await run.prepare?.(context, { machineId, command: 'make', folder: '/w' });
      return { value, target: value === undefined ? '' : run.target(value) };
    };
    const onBare = await prepared('m_bare');
    expect(onBare.value).toMatchObject({ direct: true });
    expect(onBare.target).toBe('make (on m_bare, directly (no sandbox))');
    // A machine that places sandboxes, one held at Sandbox, and one that does not say: its sandbox, as before.
    for (const id of ['m_boxed', 'm_low', 'm_quiet']) {
      const each = await prepared(id);
      expect(each.value).not.toHaveProperty('direct');
      expect(each.target).toBe(`make (on ${id})`);
    }
  });
});
