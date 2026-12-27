/**
 * The `ssh` folder under the runtime's gate (A6.2), with the REAL model reviewer over a model that allows everything:
 * a read runs without asking in every mode but plan's refusals; in `auto` every write (`ssh_run`) and every write
 * lease goes to the person with the network-hardware reason, while a read lease is the reviewer's to allow; the
 * person's "deny" stops the write before the host is called.
 */
import { describe, expect, it } from 'vitest';
import { CODE_PROFILE, createRuntime, modelReviewer, type Mode, type ModelPort } from '../../index.ts';
import { done, fakePorts, scriptedModel } from '../../testing/index.ts';
import { createSshToolSet, NETWORK_WRITE_REASON, type SshAccess } from './index.ts';

/** A reviewer model that would allow anything it is asked about. */
const allowAll: ModelPort = {
  async *stream() {
    await Promise.resolve();
    yield { type: 'text.delta', text: '{"verdict":"allow"}' };
    yield done('end_turn');
  },
};

function fakeAccess(): SshAccess & { readonly ran: { command: string; as: string }[] } {
  const ran: { command: string; as: string }[] = [];
  return {
    ran,
    list: () => Promise.resolve({ ok: true, value: { targets: [], notVisible: 0 } }),
    openLease: (_project, request) =>
      Promise.resolve({ ok: true, value: { level: request.level, expiresAt: '2026-11-15T00:00:00.000Z' } }),
    run: (_project, request) => {
      ran.push({ command: request.command, as: request.as });
      return Promise.resolve({
        ok: true,
        value: { class: request.as, exitCode: 0, termination: 'exit', output: 'ok', truncated: false },
      });
    },
  };
}

async function turn(mode: Mode, calls: readonly { name: string; input: unknown }[], answer: 'allow_once' | 'deny') {
  const access = fakeAccess();
  const model = scriptedModel([
    [...calls.map((call, i) => ({ type: 'tool_use' as const, id: `c${String(i)}`, ...call })), done('tool_use')],
    [done('end_turn')],
  ]);
  const runtime = createRuntime(
    fakePorts({ model, reviewer: modelReviewer({ model: allowAll }) }),
    { ...CODE_PROFILE, toolFolders: [], maxStepsPerTurn: 4 },
    { jsonSchemaOf: () => ({ type: 'object' }), extraToolSets: [createSshToolSet(access)] },
  );
  const session = await runtime.createSession({
    projectId: 'p1',
    title: 'ssh',
    mode,
    ceiling: { max: 'bypass', reason: 'keys' },
  });
  const asked: { tool: string; escalation: string | null }[] = [];
  await runtime.runTurn(
    session.id,
    'Check the router.',
    {
      emit: () => undefined,
      askPerson: (request, escalation) => {
        asked.push({ tool: request.tool, escalation });
        return Promise.resolve(answer);
      },
    },
    new AbortController().signal,
  );
  return { asked, ran: access.ran };
}

const read = { name: 'ssh_read', input: { targetId: 'target-1', command: 'show interfaces' } };
const write = { name: 'ssh_run', input: { targetId: 'target-1', command: 'configure; set interface down' } };
const lease = (level: 'read' | 'write') => ({
  name: 'open_ssh_lease',
  input: { targetId: 'target-1', level, purpose: 'check the router' },
});

describe('ssh tools under the gate', () => {
  it('auto: a read runs without asking; every write goes to the person, whatever the reviewer would say', async () => {
    const { asked, ran } = await turn('auto', [read, write], 'allow_once');
    expect(asked).toEqual([{ tool: 'ssh_run', escalation: expect.stringContaining(NETWORK_WRITE_REASON) as string }]);
    expect(ran).toEqual([
      { command: 'show interfaces', as: 'read' },
      { command: 'configure; set interface down', as: 'write' },
    ]);
  });

  it('auto: the person declining stops the write before it is sent', async () => {
    const { asked, ran } = await turn('auto', [write], 'deny');
    expect(asked).toHaveLength(1);
    expect(ran).toEqual([]);
  });

  it('auto: a write lease is the person’s to give; a read lease is the reviewer’s', async () => {
    const { asked } = await turn('auto', [lease('read'), lease('write')], 'allow_once');
    expect(asked).toEqual([{ tool: 'open_ssh_lease', escalation: expect.stringContaining('a write lease') as string }]);
  });

  it('plan refuses the write and still runs the read; ask asks for the write only', async () => {
    const planned = await turn('plan', [read, write], 'allow_once');
    expect(planned.ran.map((each) => each.as)).toEqual(['read']);
    expect(planned.asked).toEqual([]);
    const asking = await turn('ask', [read, write], 'allow_once');
    expect(asking.asked.map((each) => each.tool)).toEqual(['ssh_run']);
  });
});
