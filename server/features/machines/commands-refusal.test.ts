/**
 * A tool call on a machine whose agent closes the lease before its tool host says hello is refused as `unavailable`
 * with what to do instead, not a bare 500 "Internal error" (overnight 2026-11-19, the app hunt's finding 8).
 */
import { describe, expect, it } from 'vitest';
import { MachineCommands } from './commands.ts';
import { answering } from './panel.ts';
import { MachineRefusal, type MachinesService } from './service.ts';

const actor = { userId: 'u1', serverAdmin: false };

function commandsFailingWith(error: Error, sandboxes = true, level = 'full', asked: unknown[] = []) {
  const machines = {
    machine: () => Promise.resolve({ sandboxes, name: 'm1' }),
    levelOf: () => Promise.resolve({ level, reason: 'its ceiling' }),
    startLease: (_actor: unknown, request: { level: string }) => {
      asked.push(request.level);
      return Promise.reject(error);
    },
  } as unknown as MachinesService;
  return new MachineCommands({
    machines,
    hub: { entry: () => undefined } as never,
    db: {} as never,
  });
}

describe('a tool call the machine cannot take', () => {
  it('is refused as unavailable, naming the shell as the way out', async () => {
    const run = commandsFailingWith(new Error('the tool host closed the connection')).run(actor, 'm1', {
      job: 'tool',
      command: 'uname -a',
      root: '/tmp',
    });
    await expect(run).rejects.toBeInstanceOf(MachineRefusal);
    await expect(run).rejects.toMatchObject({
      code: 'unavailable',
      message: expect.stringContaining('shell') as string,
    });
    await expect(answering(() => run)).rejects.toMatchObject({ code: 'unavailable' });
  });

  it('negative control: any other failure is left as it was', async () => {
    const run = commandsFailingWith(new Error('disk full')).run(actor, 'm1', {
      job: 'tool',
      command: 'uname -a',
      root: '/tmp',
    });
    await expect(run).rejects.toThrow('disk full');
    await expect(run).rejects.not.toBeInstanceOf(MachineRefusal);
  });
});

describe('the level a tool call runs at when none is asked', () => {
  /** The level the lease was asked at, for a machine that does or does not place sandboxes, held at `level`. */
  async function levelAsked(sandboxes: boolean, level: string, asked?: 'sandbox' | 'direct'): Promise<unknown> {
    const levels: unknown[] = [];
    const run = commandsFailingWith(new Error('stop here'), sandboxes, level, levels).run(actor, 'm1', {
      job: 'tool',
      command: 'uname -a',
      root: '/tmp',
      ...(asked === undefined ? {} : { level: asked }),
    });
    await expect(run).rejects.toThrow('stop here');
    return levels[0];
  }

  it('stays in the sandbox on a machine that places sandboxes, whatever level it allows', async () => {
    expect(await levelAsked(true, 'full')).toBe('sandbox');
    expect(await levelAsked(true, 'direct')).toBe('sandbox');
    expect(await levelAsked(true, 'sandbox')).toBe('sandbox');
  });

  it('runs Direct on a machine that places no sandboxes only where its level allows Direct', async () => {
    expect(await levelAsked(false, 'full')).toBe('direct');
    expect(await levelAsked(false, 'direct')).toBe('direct');
    expect(await levelAsked(false, 'sandbox')).toBe('sandbox');
  });

  it('a level asked is the level used', async () => {
    expect(await levelAsked(true, 'full', 'direct')).toBe('direct');
    expect(await levelAsked(false, 'full', 'sandbox')).toBe('sandbox');
  });
});
