/**
 * `run_on_machine` hands the machine the turn's Stop and streams what the machine prints onto the turn (a `command`
 * card updated in place), and a call that stopped before the machine answered keeps its reason for the model
 * (`cancelled_by_person`, never `failed`). The negative control: a port that ignores the signal is still waited for.
 */
import { describe, expect, it } from 'vitest';
import type { AgentToolContext } from '../types.ts';
import { runOnMachineTool, type MachinesPort, type RunOnMachineAnswer } from './index.ts';

function contextOf(signal: AbortSignal) {
  const parts: { id: string; status: string; output: string }[] = [];
  const context = {
    session: { id: 's1', projectId: 'p1' },
    signal,
    emitPart: (part: { id: string; status: string; output: string }) => parts.push(part),
  } as unknown as AgentToolContext;
  return { context, parts };
}

const input = { machineId: 'm1', command: 'tail -f log', folder: '/srv' } as never;

describe('run_on_machine, live', () => {
  it('streams the output onto one card and answers Stop as cancelled_by_person', async () => {
    const stop = new AbortController();
    const port: MachinesPort & Required<Pick<MachinesPort, 'run'>> = {
      list: () => Promise.resolve({ visible: [], notVisible: 0 }),
      run: (_session, _input, context) =>
        new Promise<RunOnMachineAnswer>((resolve) => {
          context?.onOutput?.('line 1\n');
          context?.signal?.addEventListener('abort', () => {
            resolve({ ok: false, reason: 'cancelled_by_person', message: 'The person stopped this.' });
          });
        }),
    };
    const { context, parts } = contextOf(stop.signal);
    const running = runOnMachineTool(port).execute(context, input);
    await new Promise((done) => setTimeout(done, 400));
    expect(parts.at(-1)).toMatchObject({ status: 'running', output: 'line 1\n' });
    stop.abort();
    expect(await running).toMatchObject({ ok: false, reason: 'cancelled_by_person' });
    expect(parts.at(-1)).toMatchObject({ status: 'cancelled' });
    expect(new Set(parts.map((part) => part.id)).size).toBe(1);
  });

  it('negative control: a port that ignores the signal is still waited for', async () => {
    const stop = new AbortController();
    const port: MachinesPort & Required<Pick<MachinesPort, 'run'>> = {
      list: () => Promise.resolve({ visible: [], notVisible: 0 }),
      run: () => new Promise<RunOnMachineAnswer>(() => undefined),
    };
    const { context } = contextOf(stop.signal);
    let settled = false;
    void runOnMachineTool(port)
      .execute(context, input)
      .then(() => (settled = true));
    stop.abort();
    await new Promise((done) => setTimeout(done, 500));
    expect(settled).toBe(false);
  });
});
