/**
 * An agent takes back its own pending deploy card, and a newer request for the same target replaces the older one
 * (./desk.ts): both leave the old card marked (withdrawn / superseded), never decided, never another session's.
 */
import { describe, expect, it } from 'vitest';
import { localDeployRules } from './access.ts';
import { DeployDesk } from './desk.ts';
import type { SelfDeployAsk, StartAnswer } from './protocol.ts';

function world() {
  const starts: SelfDeployAsk[] = [];
  let n = 0;
  const desk = new DeployDesk({
    rules: localDeployRules(
      [
        { id: 'cuck', name: 'the app' },
        { id: 'hub', name: 'the hub' },
      ],
      'owner',
    ),
    protocol: {
      start(ask): Promise<StartAnswer> {
        starts.push(ask);
        return Promise.resolve({ status: 'started', jobId: 'job-1', coupling: 'target' });
      },
    },
    runner: { jobs: () => Promise.resolve([]), job: () => Promise.resolve('not_found') },
    askerOf: () => ({ userId: 'owner' }),
    runOf: () => 'run-1',
    // The person never answers: the card is gone only when the desk says so (the poll in ./local.ts reads its state).
    ask: (card) =>
      new Promise((resolve) => {
        const timer = setInterval(() => {
          if (card.state !== 'pending') {
            clearInterval(timer);
            resolve(false);
          }
        }, 5);
      }),
    notice: () => Promise.resolve(),
    newId: () => `id-${String((n += 1))}`,
  });
  return { desk, starts };
}

const signal = new AbortController().signal;
const ask = (sessionId = 's-1', targetId = 'cuck', version = 'v2') => ({ sessionId, targetId, version, why: 'ships' });

describe('withdrawing a deploy card', () => {
  it('lets the session that filed it take it back, with or without the deploy- prefix, and deploys nothing', async () => {
    const w = world();
    await w.desk.access.request(ask(), signal);
    await w.desk.access.request(ask('s-1', 'hub'), signal);
    expect(await w.desk.access.withdraw?.({ sessionId: 's-1', approvalId: 'deploy-id-1' })).toEqual({
      status: 'withdrawn',
      approvalId: 'deploy-id-1',
    });
    expect(await w.desk.access.withdraw?.({ sessionId: 's-1', approvalId: 'id-2' })).toMatchObject({
      status: 'withdrawn',
    });
    await w.desk.idle();
    expect(w.desk.card('deploy-id-1')?.state).toBe('withdrawn');
    expect(w.starts).toEqual([]);
    expect(await w.desk.access.withdraw?.({ sessionId: 's-1', approvalId: 'deploy-id-1' })).toEqual({
      status: 'not_pending',
      state: 'withdrawn',
    });
  });

  it('never withdraws a card another session filed, nor one that does not exist', async () => {
    const w = world();
    await w.desk.access.request(ask('s-1'), signal);
    expect(await w.desk.access.withdraw?.({ sessionId: 's-2', approvalId: 'deploy-id-1' })).toEqual({
      status: 'not_found',
    });
    expect(await w.desk.access.withdraw?.({ sessionId: 's-1', approvalId: 'deploy-nope' })).toEqual({
      status: 'not_found',
    });
    expect(w.desk.card('deploy-id-1')?.state).toBe('pending');
    await w.desk.access.withdraw?.({ sessionId: 's-1', approvalId: 'deploy-id-1' });
    await w.desk.idle();
  });
});

describe('a newer request for the same target', () => {
  it('supersedes the same session’s pending card, keeps it marked, and leaves other targets and sessions alone', async () => {
    const w = world();
    await w.desk.access.request(ask('s-1', 'cuck', 'v2'), signal);
    await w.desk.access.request(ask('s-1', 'hub', 'v9'), signal);
    await w.desk.access.request(ask('s-2', 'cuck', 'v5'), signal);
    const answer = await w.desk.access.request(ask('s-1', 'cuck', 'v3'), signal);
    expect(answer).toMatchObject({ status: 'awaiting_approval', supersedes: ['deploy-id-1'] });
    expect(w.desk.card('deploy-id-1')?.state).toBe('superseded');
    expect(w.desk.card('deploy-id-2')?.state).toBe('pending');
    expect(w.desk.card('deploy-id-3')?.state).toBe('pending');
    expect(w.desk.card('deploy-id-4')?.state).toBe('pending');
    for (const id of ['id-2', 'id-3', 'id-4'])
      await w.desk.access.withdraw?.({ sessionId: id === 'id-3' ? 's-2' : 's-1', approvalId: id });
    await w.desk.idle();
    expect(w.starts).toEqual([]);
  });
});
