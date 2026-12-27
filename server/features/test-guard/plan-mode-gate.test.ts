/**
 * A plan-mode turn cannot write files, so any protected change the turn-end gate sees is someone else's (another
 * chat's commits in the shared tree since this chat's kept base). The gate passes it and renews the base, never sending
 * the plan turn back. Owner's "Long Research" (2026-12-10): its base was kept from 2026-12-09, every later test
 * commit was blamed on it, and the plan-mode model was sent back again and again instead of submitting its plan.
 */
import { describe, expect, it } from 'vitest';
import { ledgerFor, type AgentSession } from '@cuckcode/agent-runtime';
import { QUALITY_DEFAULTS, type StopGateInput } from '@cuckcode/agent-runtime/quality';
import { fakePorts, scriptedModel } from '@cuckcode/agent-runtime/testing';
import { createTestGuard, testsStopGate, type TestGuardPorts } from './service.ts';
import { memoryTestGuardStore } from './store.ts';

const SESSION_ID = 's-plan';
const sessionIn = (mode: AgentSession['mode']): AgentSession => ({
  id: SESSION_ID,
  projectId: 'p',
  profile: 'code',
  mode,
  parentId: null,
  subagent: null,
  title: 'work',
  status: 'idle',
  ledger: ledgerFor(SESSION_ID, 'p', null, null),
  createdAt: 0,
  updatedAt: 0,
});
const stopInput = (mode: AgentSession['mode']): StopGateInput => ({
  ports: fakePorts({ model: scriptedModel([]) }),
  harness: undefined,
  session: sessionIn(mode),
  task: 'Plan the usage recovery',
  turnId: 't',
  steps: [],
  changedPaths: [],
  lastText: 'plan submitted',
  returns: 0,
  signal: new AbortController().signal,
});

const TEST = "it('adds', () => { expect(sum(2, 3)).toEqual(5); });\n";

function trees() {
  const commits = new Map<string, Readonly<Record<string, string>>>([['base', { 'tests/sum.test.ts': TEST }]]);
  let now: Record<string, string> = { ...commits.get('base') };
  let taken = 0;
  const ports: TestGuardPorts = {
    treeNow() {
      const id = taken === 0 ? 'base' : `now-${String(taken)}`;
      taken += 1;
      if (id !== 'base') commits.set(id, { ...now });
      return Promise.resolve(id);
    },
    readAt: (_s, commit, file) => Promise.resolve(commits.get(commit)?.[file] ?? null),
    readNow: (_s, file) => Promise.resolve(now[file] ?? null),
    changedFiles(_s, from, to) {
      const a = commits.get(from) ?? {};
      const b = commits.get(to) ?? {};
      return Promise.resolve([...new Set([...Object.keys(a), ...Object.keys(b)])].filter((f) => a[f] !== b[f]));
    },
    testGlobs: () => Promise.resolve([]),
    now: () => new Date(0),
  };
  return {
    ports,
    set(file: string, text: string) {
      now = { ...now, [file]: text };
    },
  };
}

describe('the turn-end test gate in plan mode', () => {
  it('passes a plan turn over someone else’s test change and renews the base', async () => {
    const tree = trees();
    const store = memoryTestGuardStore();
    const guard = createTestGuard(store, tree.ports, 'u-1');
    const gate = testsStopGate(
      () => guard,
      () => Promise.resolve(new Set<string>()),
      () => Promise.resolve(QUALITY_DEFAULTS),
    );
    expect(await guard.turnBase(SESSION_ID)).toBe('base');
    // Another chat commits a test change into the shared tree.
    tree.set('tests/sum.test.ts', TEST.replace('toEqual(5)', 'toBe(5)'));

    expect((await gate.atStop(stopInput('plan'))).verdict).toBe('pass');
    // The base renewed: the next (build-mode) turn starts from the tree as it is, so the old change is not its.
    expect(await guard.turnBase(SESSION_ID)).not.toBe('base');
    expect((await gate.atStop(stopInput('bypass'))).verdict).toBe('pass');
  });

  it('still sends a build-mode turn back over a protected change', async () => {
    const tree = trees();
    const guard = createTestGuard(memoryTestGuardStore(), tree.ports, 'u-1');
    const gate = testsStopGate(
      () => guard,
      () => Promise.resolve(new Set<string>()),
      () => Promise.resolve(QUALITY_DEFAULTS),
    );
    await guard.turnBase(SESSION_ID);
    tree.set('tests/sum.test.ts', TEST.replace('toEqual(5)', 'toBeDefined()'));
    expect((await gate.atStop(stopInput('bypass'))).verdict).toBe('return');
  });
});
