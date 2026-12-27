/**
 * The turn's own protections, each one a project may turn off (backlog supervisor-behavior-configurable): loop
 * protection (a repeated call gets a note, then the turn ends), thought-loop protection (long reasoning that changes
 * nothing lowers the effort) and the unfinished-work check (a reply ending on a step it did not take is sent back).
 * Off, each does nothing and says nothing; on (or not said), each behaves as before.
 */
import { describe, expect, it } from 'vitest';
import { qualityHooks } from '../quality/index.ts';
import type { StopGateInput } from '../quality/ports.ts';
import { unfinishedIntentGate } from '../quality/unfinished-intent.ts';
import { QUALITY_DEFAULTS } from '../quality/switches.ts';
import type { AgentSession } from '../types.ts';
import {
  breakerForTurn,
  DEFAULT_LOOP_BREAKER,
  loopBreaker,
  type LoopBreakerSettings,
  type RoundCall,
  type RoundSeen,
} from './loop-breaker.ts';

const call = (name: string, input: unknown): RoundCall => ({
  name,
  input,
  error: null,
  progress: false,
  readOnly: false,
});
const round = (over: Partial<RoundSeen> = {}): RoundSeen => ({
  mode: 'acceptEdits',
  chosen: 'high',
  thinkingChars: 0,
  calls: [call('run_command', { command: 'npm test' })],
  canForce: () => false,
  ...over,
});

/** The breaker's model notes and person notes over `rounds` copies of `seen`. */
function run(settings: LoopBreakerSettings, seen: RoundSeen, rounds: number) {
  const breaker = loopBreaker(settings);
  const modelNotes: string[] = [];
  const personNotes: string[] = [];
  const efforts: (string | null)[] = [];
  for (let i = 0; i < rounds; i += 1) {
    const verdict = breaker.afterRound(seen);
    if (verdict.modelNote !== null) modelNotes.push(verdict.modelNote);
    if (verdict.end !== null) personNotes.push(verdict.end);
    personNotes.push(...verdict.personNotes);
    efforts.push(breaker.effort('high'));
  }
  return { modelNotes, personNotes, efforts };
}

describe('loop protection (repeated calls)', () => {
  const repeated = round();

  it('on: the same call three times gets a note, and going on ends the turn', () => {
    const seen = run(DEFAULT_LOOP_BREAKER, repeated, 4);
    expect(seen.modelNotes).toHaveLength(1);
    expect(seen.personNotes.length).toBeGreaterThan(0);
  });

  it('off: the same calls get no note and the turn is never ended', () => {
    const seen = run({ ...DEFAULT_LOOP_BREAKER, repeats: false }, repeated, 6);
    expect(seen.modelNotes).toEqual([]);
    expect(seen.personNotes).toEqual([]);
  });
});

describe('thought-loop protection (long reasoning, nothing changed)', () => {
  const overthinking = round({ calls: [], thinkingChars: DEFAULT_LOOP_BREAKER.longThinkingChars + 1 });

  it('on: two long rounds that change nothing lower the effort, with a note', () => {
    const seen = run(DEFAULT_LOOP_BREAKER, overthinking, 2);
    expect(seen.efforts.at(-1)).toBe('medium');
    expect(seen.personNotes.some((note) => note.startsWith('Effort lowered'))).toBe(true);
  });

  it('off: the effort is the person’s, and nothing is said', () => {
    const seen = run({ ...DEFAULT_LOOP_BREAKER, overthinking: false }, overthinking, 4);
    expect(seen.efforts).toEqual(['high', 'high', 'high', 'high']);
    expect(seen.personNotes).toEqual([]);
  });
});

describe('the breaker of one turn (breakerForTurn)', () => {
  const session = { id: 's', projectId: 'p' } as unknown as AgentSession;
  const signal = new AbortController().signal;

  it('fixed settings, or none', async () => {
    expect(await breakerForTurn(DEFAULT_LOOP_BREAKER, session, signal)).not.toBeNull();
    expect(await breakerForTurn(undefined, session, signal)).toBeNull();
  });

  it('asks the host for each turn: both protections off is no breaker at all', async () => {
    const asked: string[] = [];
    const source = (of: AgentSession) => {
      asked.push(of.projectId);
      return Promise.resolve({ ...DEFAULT_LOOP_BREAKER, repeats: false, overthinking: false });
    };
    expect(await breakerForTurn(source, session, signal)).toBeNull();
    expect(asked).toEqual(['p']);
    expect(await breakerForTurn(() => Promise.resolve(null), session, signal)).toBeNull();
    expect(await breakerForTurn(() => Promise.resolve(DEFAULT_LOOP_BREAKER), session, signal)).not.toBeNull();
  });
});

describe('the unfinished-work check', () => {
  const input = {
    turnId: 't1',
    lastText: 'I read the loop. Let me check the registry.',
    returns: 0,
    signal: new AbortController().signal,
    session: { id: 's', projectId: 'p' },
    steps: [],
    changedPaths: [],
    task: 'x',
  } as unknown as StopGateInput;

  it('on (or not said): a reply ending on a step it did not take is sent back', async () => {
    expect((await unfinishedIntentGate().atStop(input)).verdict).toBe('return');
    expect((await unfinishedIntentGate(() => Promise.resolve(true)).atStop(input)).verdict).toBe('return');
  });

  it('off: the same reply passes', async () => {
    expect((await unfinishedIntentGate(() => Promise.resolve(false)).atStop(input)).verdict).toBe('pass');
  });

  it('the bundle’s gate asks the host’s switch with the turn’s session', async () => {
    const asked: string[] = [];
    const hooks = qualityHooks({
      switches: () => Promise.resolve(QUALITY_DEFAULTS),
      unfinishedWork: (session) => {
        asked.push(session.projectId);
        return Promise.resolve(false);
      },
    });
    const gate = hooks.stopGates.find((each) => each.id === 'unfinished');
    expect((await gate?.atStop(input))?.verdict).toBe('pass');
    expect(asked).toEqual(['p']);
  });
});
