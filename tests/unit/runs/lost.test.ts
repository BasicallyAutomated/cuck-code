/**
 * A role's machine lost mid-run (A4.6): a call on a worker that stays disconnected past the grace fails with
 * RoleLost instead of waiting for a reconnect that may never come; a blip shorter than the grace does not.
 * The real proof (the Windows PC's connection cut mid-run) is scripts/verify/multiplayer-3m.ts's negative control.
 */
import { describe, expect, it } from 'vitest';
import { unlessLost } from '../../../server/features/runs/worker-host.ts';
import { RoleLost } from '../../../server/features/runs/types.ts';

const never = new Promise<string>(() => undefined);

describe('unlessLost', () => {
  it('fails a call with RoleLost once its machine stays offline past the grace', async () => {
    const started = Date.now();
    const error = await unlessLost(never, () => false, 'studio-pc', 1_000).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(RoleLost);
    expect((error as RoleLost).message).toBe('studio-pc lost its connection to the server.');
    expect(Date.now() - started).toBeGreaterThanOrEqual(1_000);
  });

  it('a blip shorter than the grace is not a loss; the answer still arrives', async () => {
    let online = false;
    setTimeout(() => {
      online = true;
    }, 600);
    const answer = new Promise<string>((resolve) =>
      setTimeout(() => {
        resolve('done');
      }, 2_000),
    );
    await expect(unlessLost(answer, () => online, 'scratch-vm', 1_500)).resolves.toBe('done');
  });

  it('a connected machine’s call answers as it would (and its errors pass through)', async () => {
    await expect(unlessLost(Promise.resolve(7), () => true, 'x')).resolves.toBe(7);
    await expect(unlessLost(Promise.reject(new Error('boom')), () => true, 'x')).rejects.toThrow('boom');
  });
});
