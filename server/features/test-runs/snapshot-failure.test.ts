/**
 * A test job whose snapshot checkout fails (`git worktree add` refused) ends as an error the session can read: the
 * rejection never floats (an unhandled rejection used to surface during run-tests-no-lane.test.ts), and the machine
 * the job was placed on is released.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { CuckGitService } from '../git/service.ts';
import { TestJobService } from './service.ts';

describe('a test job whose snapshot cannot be checked out', () => {
  const unhandled: unknown[] = [];
  const onUnhandled = (reason: unknown): void => {
    unhandled.push(reason);
  };
  beforeEach(() => {
    unhandled.length = 0;
    process.on('unhandledRejection', onUnhandled);
  });
  afterEach(() => {
    process.off('unhandledRejection', onUnhandled);
  });

  it('settles as an error, releases its ticket and leaves no unhandled rejection', async () => {
    const released: string[] = [];
    const git = {
      resolve: () => Promise.resolve('c0ffee'),
      treeOf: () => Promise.resolve('tree'),
      snapshot: () => Promise.reject(new Error('git worktree failed')),
      dropSnapshot: () => Promise.resolve(),
    } as unknown as CuckGitService;
    const service = new TestJobService({
      git,
      dataFolder: '/nowhere',
      checkpoint: null,
      placement: {
        place: () => Promise.resolve({ ticketId: 't1', status: { state: 'placed', machineId: 'm1' } }),
        status: () => Promise.reject(new Error('unused')),
        release: (ticketId: string) => {
          released.push(ticketId);
          return Promise.resolve();
        },
      },
      executor: { run: () => Promise.reject(new Error('never reached')) },
    });
    const started = await service.start({
      projectId: 'p',
      sessionId: 's',
      laneId: null,
      worktree: '/nowhere',
      branch: 'main',
      base: 'HEAD',
      command: 'true',
      targeted: false,
      label: 'main',
    });
    const done = await service.settled(started.id);
    expect(done.status).toBe('error');
    expect(done.output).toContain('git worktree failed');
    expect(released).toEqual(['t1']);
    await new Promise((resolve) => setImmediate(resolve));
    expect(unhandled).toEqual([]);
  });
});
