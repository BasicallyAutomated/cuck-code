/**
 * In a project with no test runner repro first holds nothing and the stop does not demand a repro test: the fix is
 * recorded as unreproduced with a note that no runner exists (backlog D-permissions-04).
 */
import type { TestRunResult } from '@cuckcode/agent-runtime';
import { describe, expect, it } from 'vitest';
import { createReproFirstService, type ReproFirstPorts } from './service.ts';
import { memoryReproFirstStore } from './store.ts';

const ports = (hasRunner: boolean | undefined): ReproFirstPorts => ({
  treeNow: () => Promise.resolve('abc1234'),
  head: () => Promise.resolve('abc1234'),
  runTests: (): Promise<readonly TestRunResult[]> => Promise.resolve([]),
  runRegression: () => Promise.resolve({ after: [] }),
  hashes: () => Promise.resolve({}),
  now: () => 1,
  ...(hasRunner === undefined ? {} : { hasRunner: () => Promise.resolve(hasRunner) }),
});
const begin = { sessionId: 's', ownerUserId: 'u', task: 'fix the crash in sum', firstEdit: true };
const call = { readOnly: false, effect: 'edit' as const, paths: ['src/sum.js'] };

describe('repro first without a test runner', () => {
  it('holds a code edit when the project has a runner', async () => {
    const service = createReproFirstService(memoryReproFirstStore(), ports(true));
    await service.begin(begin);
    expect((await service.gate('s', call)).allow).toBe(false);
  });
  it('does not hold a code edit when it has none, and settles with a note', async () => {
    const service = createReproFirstService(memoryReproFirstStore(), ports(false));
    await service.begin(begin);
    expect((await service.gate('s', call)).allow).toBe(true);
    const settled = await service.settleWithoutRunner('s');
    expect(settled?.phase).toBe('unreproduced');
    expect(settled?.tried).toContain('no test runner');
  });
  it('settles nothing when a runner exists', async () => {
    const service = createReproFirstService(memoryReproFirstStore(), ports(true));
    await service.begin(begin);
    expect(await service.settleWithoutRunner('s')).toBeNull();
  });
});
