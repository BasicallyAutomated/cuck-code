/**
 * The durable recovery job's orchestration (./recovery-runtime.ts): the sequencing rules around the atomic claim,
 * the settings, the account decision and the queue. The pieces are mocked (claim, holds, finish, the pick, the
 * settings read, enqueue, asOwner) with fixed Dates; what is tested is the order and the payloads, not the SQL.
 */
import type { CodeSessionRecovery } from '../../../src/api/contract/index.ts';
import type { AppServices } from '../../core/module.ts';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { RecoveryOutcome } from './recovery-runtime.ts';

const state = vi.hoisted(() => ({
  claim: null as CodeSessionRecovery | null,
  claimArgs: [] as unknown[],
  retryArgs: [] as unknown[],
  pick: { account: null as string | null, retryAt: null as Date | null },
  settings: { autoResume: true, accountCycling: false, accountCycle: [] as readonly string[] },
  holds: new Map<string, Date | null>(),
  /** Every call in order, so a test can assert sequencing, not just membership. */
  calls: [] as string[],
  enqueued: [] as { payload: unknown; options: unknown }[],
}));

vi.mock('./store.ts', () => ({
  asOwner: async (_services: unknown, _owner: unknown, fn: (db: unknown) => Promise<unknown>) => fn({}),
}));

vi.mock('./recovery-store.ts', () => ({
  claimRecovery: (...args: unknown[]) => {
    state.calls.push('claim');
    state.claimArgs.push(...args);
    return Promise.resolve(state.claim);
  },
  finishRecovery: () => {
    state.calls.push('finish');
    return Promise.resolve();
  },
  retryRecovery: (...args: unknown[]) => {
    state.calls.push('retry');
    state.retryArgs.push(...args);
    return Promise.resolve(true);
  },
  accountHolds: () => {
    state.calls.push('holds');
    return Promise.resolve(state.holds);
  },
}));

vi.mock('./recovery-settings.ts', () => ({
  recoverySettingsOf: () => Promise.resolve(state.settings),
}));

vi.mock('./recovery-pick.ts', () => ({
  pickRecoveryAccount: () => {
    state.calls.push('pick');
    return state.pick;
  },
}));

vi.mock('../../core/jobs/queue.ts', () => ({
  enqueue: (_db: unknown, _type: string, payload: unknown, options: unknown) => {
    state.calls.push('enqueue');
    state.enqueued.push({ payload, options });
    return Promise.resolve();
  },
}));

import { RECOVERY_JOB, runRecovery } from './recovery-runtime.ts';

const now = new Date('2026-12-13T19:00:00Z');
const later = new Date('2026-12-13T20:00:00Z');

const services = { db: {} } as unknown as AppServices;
const owner = { userId: 'u1', orgId: null };
const sessionId = 's1';
const generation = 7;

const recovery = (patch: Partial<CodeSessionRecovery> = {}): CodeSessionRecovery => ({
  generation,
  state: 'running',
  runAt: now.toISOString(),
  accountId: 'acct-a',
  failedTurnId: 't1',
  ...patch,
});

beforeEach(() => {
  state.claim = null;
  state.claimArgs = [];
  state.retryArgs = [];
  state.pick = { account: null, retryAt: null };
  state.settings = { autoResume: true, accountCycling: false, accountCycle: [] };
  state.holds = new Map();
  state.calls = [];
  state.enqueued = [];
});

describe('runRecovery', () => {
  it('RECOVERY_JOB names the durable job', () => {
    expect(RECOVERY_JOB).toBe('sessions.recovery');
  });

  it('a null claim is stale: nothing else runs', async () => {
    state.claim = null;
    const outcome: RecoveryOutcome = await runRecovery(services, owner, sessionId, generation, now);
    expect(outcome).toBe('stale');
    expect(state.calls).toEqual(['claim']);
  });

  it('the pick says give up: finishRecovery once, no enqueue', async () => {
    state.claim = recovery();
    state.pick = { account: null, retryAt: null };
    const outcome = await runRecovery(services, owner, sessionId, generation, now);
    expect(outcome).toBe('gave-up');
    expect(state.calls).toEqual(['claim', 'holds', 'pick', 'finish']);
    expect(state.enqueued).toHaveLength(0);
  });

  it('the pick says retry: retryRecovery BEFORE enqueue, with the SAME generation, and finishRecovery NOT called', async () => {
    state.claim = recovery();
    state.pick = { account: 'acct-b', retryAt: later };
    const outcome = await runRecovery(services, owner, sessionId, generation, now);
    expect(outcome).toBe('rescheduled');
    expect(state.calls).toEqual(['claim', 'holds', 'pick', 'retry', 'enqueue']);
    expect(state.retryArgs).toEqual([services, owner, sessionId, generation, later]);
    expect(state.enqueued).toEqual([
      { payload: { sessionId, generation, owner }, options: { runAt: later, dedupeKey: `recovery:${sessionId}` } },
    ]);
  });

  it('an account is available now: the continuation branch runs before finishRecovery (the stub throws)', async () => {
    state.claim = recovery();
    state.pick = { account: 'acct-b', retryAt: null };
    // continueOnAccount is the next slice's stub: it throws, and the run catches it to requeue (retryRecovery)
    // before rethrowing — finishRecovery must NOT have run.
    await expect(runRecovery(services, owner, sessionId, generation, now)).rejects.toThrow(
      'recovery continuation: next slice (2026-12-13)',
    );
    expect(state.calls).toEqual(['claim', 'holds', 'pick', 'retry']);
    expect(state.enqueued).toHaveLength(0);
  });

  it('a rejected continuation: retryRecovery requeues at `now`, the error is rethrown, finishRecovery is not called', async () => {
    state.claim = recovery();
    state.pick = { account: 'acct-b', retryAt: null };
    // The stub's throw IS the rejected continuation: same sequencing the real one will follow.
    await expect(runRecovery(services, owner, sessionId, generation, now)).rejects.toThrow(
      'recovery continuation: next slice (2026-12-13)',
    );
    expect(state.retryArgs).toEqual([services, owner, sessionId, generation, now]);
    expect(state.calls).not.toContain('finish');
  });

  it("the claim receives exactly this run's services, owner, sessionId and generation", async () => {
    state.claim = null;
    await runRecovery(services, owner, sessionId, generation, now);
    expect(state.claimArgs).toEqual([services, owner, sessionId, generation]);
  });
});
