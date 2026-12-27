/**
 * A worker link says when it is connected: attaching a socket is not enough, the worker's `resume` must have come.
 * `onConnected` is that structured signal (the swarm's "online" waits for it instead of guessing).
 */
import { describe, expect, it } from 'vitest';
import { memoryJournal, WorkerLink, WorkerSide, workerSocketPair } from '../src/wire/worker.ts';
import { createNodeToolHost } from '../src/node/index.ts';

describe('WorkerLink connected signal', () => {
  it('is not connected on attach, and tells its listeners when the worker resumes', async () => {
    const link = new WorkerLink();
    const side = await WorkerSide.start({
      journal: memoryJournal(),
      createHost: (open) => createNodeToolHost({ root: open.root, env: {} }),
    });
    const [hub, worker] = workerSocketPair();
    link.attach(hub);
    expect(link.connected).toBe(false);
    const told = new Promise<boolean>((resolve) => {
      link.onConnected(() => {
        resolve(link.connected);
      });
    });
    side.attach(worker);
    expect(await told).toBe(true);
    link.attach(workerSocketPair()[0]);
    expect(link.connected).toBe(false);
  });
});
