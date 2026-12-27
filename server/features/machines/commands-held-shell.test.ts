/**
 * A shell lease held for a run of commands (./commands.ts `openShell`, copy_files' shell road): one lease here and one
 * at the hub for every command, each command audited, the lease ended once with `close`; the hub ending the lease
 * (a revoke, its kill switch) refuses what follows, and it is never taken again behind the person's back.
 */
import { describe, expect, it } from 'vitest';
import { MachineCommands } from './commands.ts';
import type { HubAgents, SshOutcome } from './hub-agents.ts';
import type { MachinesService } from './service.ts';

const actor = { userId: 'u1', serverAdmin: false };

function held() {
  const seen = {
    shellLeases: 0,
    hubLeases: 0,
    commands: [] as string[],
    hubClosed: 0,
    finished: [] as boolean[],
    audits: 0,
  };
  const ended = new AbortController();
  const machines = {
    ssh: null,
    machine: () => Promise.resolve({ name: 'buildhost' }),
    startShellLease: () => {
      seen.shellLeases += 1;
      return Promise.resolve({
        lease: { id: 'lease-1' },
        signal: ended.signal,
        finish: (failed: boolean) => {
          seen.finished.push(failed);
          return Promise.resolve();
        },
      });
    },
  } as unknown as MachinesService;
  const answer = (output: string): SshOutcome => ({
    exitCode: 0,
    exitSignal: null,
    output,
    truncated: false,
    ms: 1,
    killedBy: null,
  });
  const hub = {
    entry: () => ({ routes: ['ssh'] }),
    sshLease: () => {
      seen.hubLeases += 1;
      return Promise.resolve({
        run: (input: { command: string }) => {
          seen.commands.push(input.command);
          return Promise.resolve(answer(`ran ${input.command}`));
        },
        close: () => {
          seen.hubClosed += 1;
        },
      });
    },
  } as unknown as HubAgents;
  const chain = { execute: () => Promise.resolve() };
  const db = {
    insertInto: () => ({
      values: () => {
        seen.audits += 1;
        return { returning: () => ({ executeTakeFirstOrThrow: () => Promise.resolve({ id: seen.audits }) }) };
      },
    }),
    updateTable: () => ({
      set: () => ({
        where: () => ({
          ...chain,
          where: () => ({ ...chain, returning: () => ({ executeTakeFirst: () => Promise.resolve(undefined) }) }),
        }),
      }),
    }),
  } as never;
  return { commands: new MachineCommands({ machines, hub, db }), seen, ended };
}

describe('a shell lease held for a run of commands', () => {
  it('takes one lease for every command, audits each, and ends it once', async () => {
    const { commands, seen } = held();
    const shell = await commands.openShell(actor, 'm1', 'copy_files: write /srv/app');
    for (const command of ['a', 'b', 'c']) expect((await shell.run(command, {})).output).toBe(`ran ${command}`);
    await shell.close();
    await shell.close();
    expect(seen).toMatchObject({ shellLeases: 1, hubLeases: 1, commands: ['a', 'b', 'c'], hubClosed: 1, audits: 3 });
    expect(seen.finished).toEqual([false]);
  });

  it('a lease the hub ended refuses what follows and is not taken again', async () => {
    const { commands, seen, ended } = held();
    const shell = await commands.openShell(actor, 'm1', 'copy_files: write /srv/app');
    await shell.run('a', {});
    ended.abort('revoked');
    await expect(shell.run('b', {})).rejects.toThrow(/lease on buildhost ended/);
    expect(seen).toMatchObject({ shellLeases: 1, hubLeases: 1, commands: ['a'] });
    await shell.close();
  });
});
