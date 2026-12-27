/**
 * The shell road's bounds (./commands.ts `#shell`), with stand-ins for the hub and the machines service: a shell
 * with no `timeoutMs` of its own is stopped after SHELL_QUIET_DEADLINE_MS, and one that printed nothing by then answers
 * `still_running_no_output` (apphost, 2026-11-25: two silent steps sat for the full 120 s with nothing on screen);
 * Stop releases a shell the hub never answers. Each with its negative control.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { machineCallSeams, resetMachineCallSeams } from './call-deadline.ts';
import { MachineCommands, SHELL_QUIET_DEADLINE_MS } from './commands.ts';
import { MachineCallEnded, type MachinesService } from './service.ts';
import type { HubAgents, SshOutcome } from './hub-agents.ts';

const actor = { userId: 'u1', serverAdmin: false };

function commandsWith(ssh: (input: { timeoutMs?: number; signal?: AbortSignal }) => Promise<SshOutcome>) {
  const asked: { timeoutMs?: number }[] = [];
  const controller = new AbortController();
  const machines = {
    ssh: null,
    machine: () => Promise.resolve({ name: 'buildhost' }),
    startShellLease: () =>
      Promise.resolve({ lease: { id: 'lease-1' }, signal: controller.signal, finish: () => Promise.resolve() }),
  } as unknown as MachinesService;
  const hub = {
    entry: () => ({ routes: ['ssh'] }),
    ssh: (input: { timeoutMs?: number; signal?: AbortSignal }) => {
      asked.push({ ...(input.timeoutMs === undefined ? {} : { timeoutMs: input.timeoutMs }) });
      return ssh(input);
    },
  } as unknown as HubAgents;
  const db = {
    insertInto: () => ({
      values: () => ({ returning: () => ({ executeTakeFirstOrThrow: () => Promise.resolve({ id: 1 }) }) }),
    }),
    updateTable: () => ({ set: () => ({ where: () => ({ execute: () => Promise.resolve() }) }) }),
  } as never;
  return { commands: new MachineCommands({ machines, hub, db }), asked };
}

const silent: SshOutcome = {
  exitCode: null,
  exitSignal: null,
  output: '',
  truncated: false,
  ms: SHELL_QUIET_DEADLINE_MS,
  killedBy: 'timeout',
};

describe('the shell road never sits silent', () => {
  afterEach(() => {
    resetMachineCallSeams();
  });

  it('a shell with no timeout of its own is stopped at the quiet deadline, and a silent one says so', async () => {
    const { commands, asked } = commandsWith(() => Promise.resolve(silent));
    const run = commands.run(actor, 'm1', { job: 'shell', command: 'timeout 10 curl -s http://x/' });
    await expect(run).rejects.toBeInstanceOf(MachineCallEnded);
    await expect(run).rejects.toMatchObject({
      reason: 'still_running_no_output',
      message: expect.stringMatching(/printed nothing .* 60 s.*background.*timeout/) as string,
    });
    expect(asked).toEqual([{ timeoutMs: SHELL_QUIET_DEADLINE_MS }]);
  });

  it('negative control: one that printed something is its ordinary stopped result; a timeout of its own is kept', async () => {
    const { commands, asked } = commandsWith(() => Promise.resolve({ ...silent, output: 'partial\n' }));
    await expect(commands.run(actor, 'm1', { job: 'shell', command: 'long' })).resolves.toMatchObject({
      ran: true,
      output: 'partial\n',
      error: 'stopped (timeout)',
    });
    await expect(
      commands.run(actor, 'm1', { job: 'shell', command: 'long', timeoutMs: 300_000 }),
    ).resolves.toMatchObject({ ran: true, error: 'stopped (timeout)' });
    expect(asked).toEqual([{ timeoutMs: SHELL_QUIET_DEADLINE_MS }, { timeoutMs: 300_000 }]);
  });

  it('Stop releases a shell the hub never answers, in under a second', async () => {
    const { commands } = commandsWith(() => new Promise<SshOutcome>(() => undefined));
    const stop = new AbortController();
    const run = commands.run(actor, 'm1', { job: 'shell', command: 'sleep 1000' }, { signal: stop.signal });
    await new Promise((done) => setTimeout(done, 50));
    const started = Date.now();
    stop.abort();
    await expect(run).rejects.toMatchObject({ reason: 'cancelled_by_person' });
    expect(Date.now() - started).toBeLessThan(1_000);
  });

  it('negative control: unbounded, Stop does not release it', async () => {
    machineCallSeams.bounded = () => false;
    const { commands } = commandsWith(() => new Promise<SshOutcome>(() => undefined));
    const stop = new AbortController();
    const run = commands.run(actor, 'm1', { job: 'shell', command: 'sleep 1000' }, { signal: stop.signal });
    let settled = false;
    run.then(
      () => (settled = true),
      () => (settled = true),
    );
    stop.abort();
    await new Promise((done) => setTimeout(done, 1_000));
    expect(settled).toBe(false);
  });
});
