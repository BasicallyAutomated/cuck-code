/**
 * `untilAnswered` (./call-deadline.ts) on its own: each way a wait ends early, its sentence, and that what it gave up
 * on is ended once. The negative control: switched off, the same wait is a plain await.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { callEndedMessage, machineCallSeams, resetMachineCallSeams, untilAnswered } from './call-deadline.ts';
import { MachineCallEnded } from './refusal.ts';

const never = (): Promise<never> => new Promise(() => undefined);

async function reasonOf(work: Promise<unknown>): Promise<string> {
  try {
    await work;
    return 'answered';
  } catch (error) {
    return error instanceof MachineCallEnded ? error.reason : 'other';
  }
}

describe('untilAnswered', () => {
  afterEach(() => {
    resetMachineCallSeams();
  });

  it('answers what the machine answered', async () => {
    await expect(untilAnswered(Promise.resolve(7), { machineName: 'm', deadlineMs: 1_000 })).resolves.toBe(7);
  });

  it('gives up at the deadline, once, ending what it waited on', async () => {
    const gaveUp: string[] = [];
    const reason = await reasonOf(
      untilAnswered(never(), { machineName: 'm', deadlineMs: 50, onGiveUp: (why) => gaveUp.push(why) }),
    );
    expect(reason).toBe('machine_not_answering');
    expect(gaveUp).toEqual(['machine_not_answering']);
  });

  it('a lease that ends says how it ended', async () => {
    const lease = new AbortController();
    const waiting = untilAnswered(never(), { machineName: 'buildhost', lease: lease.signal, deadlineMs: null });
    lease.abort('revoked');
    await expect(waiting).rejects.toMatchObject({
      reason: 'lease_ended',
      message: expect.stringContaining('revoked, or AutoHUB closed it') as string,
    });
  });

  it('a command quiet past its quiet deadline is not waited for; output keeps it alive', async () => {
    let last = Date.now();
    const keepAlive = setInterval(() => {
      last = Date.now();
    }, 20);
    const chatty = untilAnswered(
      new Promise((done) => {
        setTimeout(() => {
          done('finished');
        }, 300);
      }),
      { machineName: 'm', deadlineMs: null, quiet: { ms: 100, lastOutputAt: () => last } },
    );
    await expect(chatty).resolves.toBe('finished');
    clearInterval(keepAlive);
    const silent = Date.now();
    expect(
      await reasonOf(
        untilAnswered(never(), { machineName: 'm', deadlineMs: null, quiet: { ms: 100, lastOutputAt: () => silent } }),
      ),
    ).toBe('still_running_no_output');
  });

  it('no connection for the grace is no answer', async () => {
    machineCallSeams.graceMs = () => 80;
    expect(await reasonOf(untilAnswered(never(), { machineName: 'm', deadlineMs: null, connected: () => false }))).toBe(
      'machine_not_answering',
    );
  });

  it('negative control: switched off, the deadline and Stop are ignored', async () => {
    machineCallSeams.bounded = () => false;
    const stop = new AbortController();
    let settled = false;
    void untilAnswered(never(), { machineName: 'm', signal: stop.signal, deadlineMs: 20 }).then(
      () => (settled = true),
      () => (settled = true),
    );
    stop.abort();
    await new Promise((done) => setTimeout(done, 200));
    expect(settled).toBe(false);
  });

  it('every reason has a plain sentence', () => {
    expect(callEndedMessage('cancelled_by_person', 'buildhost')).toMatch(/person stopped/);
    expect(callEndedMessage('machine_not_answering', 'buildhost', { shellRoad: true })).toBe(
      'buildhost’s worker didn’t answer; retry, or send it as a shell command.',
    );
    expect(callEndedMessage('still_running_no_output', 'buildhost', { quietMs: 60_000 })).toMatch(/60 s/);
  });
});
