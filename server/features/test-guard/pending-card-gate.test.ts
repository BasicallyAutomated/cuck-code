/**
 * Test protection's turn-end gate while a `propose_test_change` card waits for the person (backlog
 * test-protection-loop, test-protection-card-loop; ./service.ts › testsStopGate). The agent proposed the change and
 * made it; until the person answers, the gate does not send the turn back every turn: it ends the turn once, saying it
 * waits on that card. The turn's base is kept, so once the person declines, the same change is sent back again; a
 * change no pending card names is still sent back at once; once approved, the turn ends cleanly.
 */
import { describe, expect, it } from 'vitest';
import { ledgerFor, type AgentSession } from '@cuckcode/agent-runtime';
import { QUALITY_DEFAULTS, type StopGateInput } from '@cuckcode/agent-runtime/quality';
import { fakePorts, scriptedModel } from '@cuckcode/agent-runtime/testing';
import { createTestGuard, testsStopGate, type TestGuardPorts } from './service.ts';
import { memoryTestGuardStore } from './store.ts';

const SESSION_ID = 's-1';
const session: AgentSession = {
  id: SESSION_ID,
  projectId: 'p',
  profile: 'code',
  mode: 'bypass',
  parentId: null,
  subagent: null,
  title: 'work',
  status: 'idle',
  ledger: ledgerFor(SESSION_ID, 'p', null, null),
  createdAt: 0,
  updatedAt: 0,
};
const stopInput = (): StopGateInput => ({
  ports: fakePorts({ model: scriptedModel([]) }),
  harness: undefined,
  session,
  task: 'Make sum() accept strings',
  turnId: 't',
  steps: [],
  changedPaths: [],
  lastText: 'done',
  returns: 0,
  signal: new AbortController().signal,
});

const TEST = "it('adds', () => { expect(sum(2, 3)).toEqual(5); });\n";

/** Two trees: the turn's base and now (each a map of files); `now` is what the test changes. */
function trees() {
  const commits = new Map<string, Readonly<Record<string, string>>>([
    ['base', { 'tests/sum.test.ts': TEST, 'tests/other.test.ts': TEST, 'src/sum.ts': 'x' }],
  ]);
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

describe('the turn-end gate while a test-change card is pending', () => {
  it('ends the turn once, waiting on the card, instead of sending it back every turn', async () => {
    const tree = trees();
    const store = memoryTestGuardStore();
    const approved = new Set<string>();
    let pending: { id: string; paths: readonly string[] }[] = [{ id: 'card-7', paths: ['tests/sum.test.ts'] }];
    const wiring = () => {
      const guard = createTestGuard(store, tree.ports, 'u-1');
      const gate = testsStopGate(
        () => guard,
        () => Promise.resolve(approved),
        () => Promise.resolve(QUALITY_DEFAULTS),
        () => Promise.resolve(pending),
      );
      return { guard, gate };
    };

    const first = wiring();
    expect(await first.guard.turnBase(SESSION_ID)).toBe('base');
    tree.set('tests/sum.test.ts', TEST.replace('toEqual(5)', 'toEqual("5")'));
    const waiting = await first.gate.atStop(stopInput());
    expect(waiting.verdict).toBe('halt');
    if (waiting.verdict !== 'halt') throw new Error('not halted');
    expect(waiting.check).toContain('card-7');
    expect(waiting.check).toContain('tests/sum.test.ts');

    // The next turn (a new wiring over the same record): still pending, still no return.
    const second = wiring();
    expect((await second.gate.atStop(stopInput())).verdict).toBe('halt');

    // A protected change no pending card names is sent back at once.
    tree.set('tests/other.test.ts', TEST.replace('toEqual(5)', 'toBeDefined()'));
    const mixed = await second.gate.atStop(stopInput());
    expect(mixed.verdict).toBe('return');
    if (mixed.verdict !== 'return') throw new Error('not returned');
    expect(mixed.message).toContain('tests/other.test.ts');
    tree.set('tests/other.test.ts', TEST);

    // The person declines: the base was kept, so the change is sent back.
    pending = [];
    const declined = wiring();
    const back = await declined.gate.atStop(stopInput());
    expect(back.verdict).toBe('return');

    // Approved instead: the turn ends cleanly.
    approved.add('tests/sum.test.ts');
    expect((await wiring().gate.atStop(stopInput())).verdict).toBe('pass');
  });
});
