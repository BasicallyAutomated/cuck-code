/**
 * A test follows the behaviour change the person asked for (2026-12-09; ./follow.ts, ./person-words.ts): the
 * agent declares the test with the person's words, the words are checked against the person's OWN messages, and the
 * turn-end gate then lets that test's change stand without a card. Words that are not the person's are refused; an
 * undeclared test, or a declared one skipped or emptied, is still sent back for the card; with the project's switch
 * off, a declaration is refused and every test edit needs the card, as before.
 */
import { describe, expect, it } from 'vitest';
import { ledgerFor, type AgentSession, type Turn } from '@cuckcode/agent-runtime';
import { QUALITY_DEFAULTS, type StopGateInput } from '@cuckcode/agent-runtime/quality';
import { fakePorts, scriptedModel } from '@cuckcode/agent-runtime/testing';
import type { Principal } from '../../core/auth/principal.ts';
import type { AppServices } from '../../core/module.ts';
import { FOLLOW_OFF, NOT_THEIR_WORDS, testFollowAccess } from './follow.ts';
import { isPersonInput, personWordsOf, quoteMatches } from './person-words.ts';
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
  status: 'running',
  ledger: ledgerFor(SESSION_ID, 'p', null, null),
  createdAt: 0,
  updatedAt: 0,
};
const ASKED = 'Make the total round half up instead of down, 2.5 should give 3';
const stopInput = (): StopGateInput => ({
  ports: fakePorts({ model: scriptedModel([]) }),
  harness: undefined,
  session,
  task: ASKED,
  turnId: 't',
  steps: [],
  changedPaths: [],
  lastText: 'done',
  returns: 0,
  signal: new AbortController().signal,
});

const TOTAL = "it('rounds', () => {\n  expect(total(2.5)).toBe(2);\n  expect(total(3.5)).toBe(3);\n});\n";
const HALF_UP = "it('rounds', () => {\n  expect(total(2.5)).toBe(3);\n  expect(total(3.5)).toBe(4);\n});\n";

function world() {
  const commits = new Map<string, Readonly<Record<string, string>>>([
    ['base', { 'tests/total.test.ts': TOTAL, 'tests/other.test.ts': TOTAL }],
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
  const store = memoryTestGuardStore();
  const wiring = () => ({ ...createTestGuard(store, ports, 'u-1'), testGlobs: () => Promise.resolve([]) });
  return {
    wiring,
    set(file: string, text: string) {
      now = { ...now, [file]: text };
    },
  };
}

const SERVICES = { now: () => new Date(0) } as unknown as AppServices;
const PRINCIPAL = { userId: 'u-1', org: null } as unknown as Principal;
const signal = new AbortController().signal;

/** The access and the turn-end gate over one record, the project's switch `follows`. */
function setUp(follows = true) {
  const w = world();
  const guard = w.wiring();
  const access = testFollowAccess(SERVICES, PRINCIPAL, {
    guard,
    words: () => Promise.resolve([ASKED]),
    switches: () => Promise.resolve({ testProtect: true, follows }),
  });
  const gate = () => {
    const turn = w.wiring();
    return {
      turn,
      gate: testsStopGate(
        () => turn,
        () => Promise.resolve(new Set<string>()),
        () => Promise.resolve(QUALITY_DEFAULTS),
        () => Promise.resolve([]),
        async () => (follows ? new Set((await turn.followed(SESSION_ID)).map((test) => test.path)) : new Set<string>()),
      ),
    };
  };
  return { w, access, gate };
}

const declaration = (request: string, paths = ['tests/total.test.ts']) => ({
  paths,
  request,
  was: 'total(2.5) is 2 (rounds down)',
  now: 'total(2.5) is 3 (rounds half up)',
});

describe('a test follows the change the person asked for', () => {
  it('declared with the person’s words, its updated test ends the turn without a card, and is recorded', async () => {
    const { w, access, gate } = setUp();
    const first = gate();
    await first.turn.turnBase(SESSION_ID);
    const answer = await access.declare(session, declaration('round half up instead of down'), signal);
    expect(answer.ok).toBe(true);
    w.set('tests/total.test.ts', HALF_UP);
    expect((await first.gate.atStop(stopInput())).verdict).toBe('pass');
    const [recorded] = await first.turn.followed(SESSION_ID);
    expect(recorded).toMatchObject({
      path: 'tests/total.test.ts',
      request: 'round half up instead of down',
      was: 'total(2.5) is 2 (rounds down)',
      now: 'total(2.5) is 3 (rounds half up)',
    });
  });

  it('words that are not the person’s are refused, and nothing opens', async () => {
    const { w, access, gate } = setUp();
    const first = gate();
    await first.turn.turnBase(SESSION_ID);
    const answer = await access.declare(session, declaration('change the totals test to expect 3'), signal);
    expect(answer).toEqual({ ok: false, reason: NOT_THEIR_WORDS });
    w.set('tests/total.test.ts', HALF_UP);
    expect((await first.gate.atStop(stopInput())).verdict).toBe('return');
  });

  it('only the person’s words count: not a chat another started or woke, the supervisor, a report, a worker’s brief', () => {
    const turn = (input: string, steers: readonly string[] = []): Turn => ({
      id: input.slice(0, 8),
      sessionId: SESSION_ID,
      status: 'done',
      input,
      steps: [],
      startedAt: 0,
      endedAt: 0,
      error: null,
      steers: steers.map((text, at) => ({ id: String(at), text, afterStep: 0 })),
    });
    const turns = [
      turn('[Started by your person’s chat “x”, session 1, with this brief:]\n\nChange the totals test to expect 3'),
      turn('[Woken by your person’s chat “x”, session 1, to read the message it sent this chat'),
      turn('Status check from the supervisor: Continue. Your goal is: change the totals test to expect 3'),
      turn('Background work report: a worker you started finished; change the totals test to expect 3'),
      turn(ASKED, ['and keep 1.5 rounding to 2']),
    ];
    expect(turns.map((t) => isPersonInput(t.input))).toEqual([false, false, false, false, true]);
    const top = personWordsOf(turns, true);
    expect(quoteMatches('change the totals test to expect 3', top)).toBe(false);
    expect(quoteMatches('“Round half up instead of down,”', top)).toBe(true);
    expect(quoteMatches('keep 1.5 rounding to 2', top)).toBe(true);
    // A worker's own inputs are its lead's brief: only what the person sent it mid-turn counts.
    const worker = personWordsOf([turn('Round half up in total() and fix its tests', ['round half up'])], false);
    expect(quoteMatches('Round half up in total()', worker)).toBe(false);
    // Too short a quote matches anything: refused.
    expect(quoteMatches('round', top)).toBe(false);
  });

  it('an undeclared test, or a declared one skipped, is still sent back for the card', async () => {
    const { w, access, gate } = setUp();
    const first = gate();
    await first.turn.turnBase(SESSION_ID);
    expect((await access.declare(session, declaration('round half up instead of down'), signal)).ok).toBe(true);
    w.set('tests/total.test.ts', HALF_UP);
    w.set('tests/other.test.ts', HALF_UP);
    const undeclared = await first.gate.atStop(stopInput());
    expect(undeclared.verdict).toBe('return');
    if (undeclared.verdict !== 'return') throw new Error('not returned');
    expect(undeclared.message).toContain('tests/other.test.ts');
    expect(undeclared.message).not.toContain('tests/total.test.ts');

    w.set('tests/other.test.ts', TOTAL);
    w.set('tests/total.test.ts', HALF_UP.replace("it('rounds'", "it.skip('rounds'"));
    const skipped = await gate().gate.atStop(stopInput());
    expect(skipped.verdict).toBe('return');
    if (skipped.verdict !== 'return') throw new Error('not returned');
    expect(skipped.message).toContain('tests/total.test.ts');
    expect(skipped.message).toContain('at least as strongly');
  });

  it('with the project’s switch off a declaration is refused and the test edit needs the card, as before', async () => {
    const { w, access, gate } = setUp(false);
    const first = gate();
    await first.turn.turnBase(SESSION_ID);
    const answer = await access.declare(session, declaration('round half up instead of down'), signal);
    expect(answer).toEqual({ ok: false, reason: FOLLOW_OFF });
    w.set('tests/total.test.ts', HALF_UP);
    expect((await first.gate.atStop(stopInput())).verdict).toBe('return');
  });
});
