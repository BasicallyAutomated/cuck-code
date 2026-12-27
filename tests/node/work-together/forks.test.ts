/**
 * A5.13 proofs: fork a session from any step; replay a failed run with another model from the recorded tool results,
 * so no tool is re-executed. NEGATIVE CONTROLS: a replay mutated to re-run a recorded call is caught by the spy on the
 * live executor; a fork mutated to ignore the forker's ceiling is caught.
 */
import type { StepToolCall, StepToolOutcome } from '@cuckcode/agent-runtime';
import { describe, expect, it } from 'vitest';
import { forkSession } from '../../../server/features/forks/fork.ts';
import { recordedResultPort, recordingsOf } from '../../../server/features/forks/recordings.ts';
import { runReplay, type ReplayModel, type ReplayOptions } from '../../../server/features/forks/replay.ts';
import { call, effectOf, failedRun, loadMutant, memoryStore, sessionOf } from './support.ts';

/** A model that asks for the given calls in one step, then stops. */
const scripted = (id: string, calls: readonly StepToolCall[]): ReplayModel => {
  let asked = false;
  return {
    id,
    step: () => {
      const toolCalls = asked ? [] : calls;
      asked = true;
      return Promise.resolve({ text: 'ok', toolCalls });
    },
  };
};

function spy() {
  const seen: string[] = [];
  const live = (c: StepToolCall): Promise<StepToolOutcome> => {
    seen.push(c.name);
    return Promise.resolve({ ok: true, value: 'RAN FOR REAL' });
  };
  return { seen, live };
}

const asked = [
  call('n1', 'read_file', { path: 'a.ts' }),
  call('n2', 'edit_file', { path: 'a.ts', to: 'const a = 2' }),
  call('n3', 'run_command', { command: 'pnpm test' }),
];

function options(over: Partial<ReplayOptions> & { readonly live: ReplayOptions['live'] }): ReplayOptions {
  return {
    recordings: recordingsOf(failedRun('s1')),
    model: scripted('other-model', asked),
    prompt: 'try again',
    onUnmatched: 'gap',
    effectOf,
    ...over,
  };
}

describe('replay (A5.13)', () => {
  it('answers a failed run from its recording with another model, running no tool, writes included', async () => {
    const live = spy();
    const result = await runReplay(options({ live: live.live }));
    expect(result.modelId).toBe('other-model');
    expect(result.calls.map((c) => c.match)).toEqual(['exact', 'exact', 'exact']);
    expect(result.calls.map((c) => (c.outcome.ok ? c.outcome.value : null))).toEqual([
      'const a = 1',
      'edited',
      'exit 1',
    ]);
    expect(result.writesAnswered).toBe(2);
    expect(live.seen).toEqual([]);
  });

  it('reports a call the recording lacks as a gap (never run) or stops there, by setting', async () => {
    const live = spy();
    const model = scripted('m', [call('x', 'read_file', { path: 'z.ts' }), call('y', 'delete_file', { path: 'a.ts' })]);
    const gap = await runReplay(options({ live: live.live, model, onUnmatched: 'gap' }));
    expect(gap.calls[0]).toMatchObject({ match: 'same-tool', source: 'recorded' });
    expect(gap.calls[1]).toMatchObject({ match: 'unmatched', source: 'gap', outcome: { ok: false, reason: 'gap' } });
    const stop = await runReplay(
      options({ live: live.live, model: scripted('m', [call('y', 'delete_file', {})]), onUnmatched: 'stop' }),
    );
    expect(stop.stoppedAt?.call.name).toBe('delete_file');
    expect(stop.calls).toEqual([]);
    expect(live.seen).toEqual([]);
  });

  it('NEGATIVE CONTROL: a replay that re-runs a recorded write tool is caught by the live-executor spy', async () => {
    const mutant = await loadMutant<{ runReplay: typeof runReplay }>(
      'forks',
      'replay.ts',
      'outcome: recorded.outcome',
      'outcome: await options.live(call)',
    );
    const live = spy();
    await mutant.runReplay(options({ live: live.live }));
    expect(live.seen).toEqual(['read_file', 'edit_file', 'run_command']);
    // …and the same assertion that passes above fails on the mutant.
    expect(live.seen).not.toEqual([]);
  });

  it('reads the recording through the port: list by turn, match by position', async () => {
    const store = memoryStore([sessionOf('s1', 'acceptEdits')], failedRun('s1'));
    const port = recordedResultPort(store);
    expect((await port.list('s1', { turnId: 't2', limit: 10 })).map((r) => r.call.id)).toEqual(['c4']);
    expect(await port.match('s1', call('q', 'edit_file', { path: 'a.ts', to: 'const a = 2' }), 1)).toMatchObject({
      match: 'exact',
    });
    expect(await port.match('s1', call('q', 'read_file', {}), 1)).toMatchObject({ match: 'unmatched', recorded: null });
  });
});

describe('fork (A5.13)', () => {
  const ids = (() => {
    let n = 0;
    return () => `copy-${String((n += 1))}`;
  })();

  it('forks from step 2 of turn 1: the new session holds what came before, the source is untouched', async () => {
    const store = memoryStore([sessionOf('s1', 'auto')], failedRun('s1'));
    const result = await forkSession(
      store,
      { sourceSessionId: 's1', turnId: 't1', stepIndex: 2, modeCeiling: 'auto' },
      ids,
    );
    if (!result.ok) throw new Error(result.reason);
    expect(result.session.id).not.toBe('s1');
    expect(result.turns).toBe(1);
    expect(result.steps).toBe(2);
    const forked = store.saved.filter((t) => t.sessionId === result.session.id);
    expect(forked).toHaveLength(1);
    expect(forked[0]?.steps.map((s) => s.index)).toEqual([1, 2]);
    expect(forked[0]?.status).toBe('stopped');
    expect(forked[0]?.id).not.toBe('t1');
    // The source still has both of its turns, whole.
    const source = store.saved.filter((t) => t.sessionId === 's1');
    expect(source.map((t) => [t.id, t.steps.length])).toEqual([
      ['t1', 3],
      ['t2', 1],
    ]);
  });

  it('forks from a later turn carrying every earlier turn whole', async () => {
    const store = memoryStore([sessionOf('s1', 'ask')], failedRun('s1'));
    const result = await forkSession(
      store,
      { sourceSessionId: 's1', turnId: 't2', stepIndex: null, modeCeiling: 'bypass' },
      ids,
    );
    if (!result.ok) throw new Error(result.reason);
    expect(result.turns).toBe(2);
    expect(result.steps).toBe(4);
  });

  it('refuses a missing session, turn or step', async () => {
    const store = memoryStore([sessionOf('s1', 'ask')], failedRun('s1'));
    const base = { sourceSessionId: 's1', turnId: 't1', stepIndex: 1, modeCeiling: 'ask' } as const;
    expect(await forkSession(store, { ...base, sourceSessionId: 'nope' }, ids)).toEqual({
      ok: false,
      reason: 'no_session',
    });
    expect(await forkSession(store, { ...base, turnId: 'nope' }, ids)).toEqual({ ok: false, reason: 'no_turn' });
    expect(await forkSession(store, { ...base, stepIndex: 0 }, ids)).toEqual({ ok: false, reason: 'no_step' });
  });

  it("holds the fork's mode to the forker's ceiling; a mutant that ignores it is caught", async () => {
    const store = memoryStore([sessionOf('s1', 'bypass')], failedRun('s1'));
    const request = { sourceSessionId: 's1', turnId: 't1', stepIndex: 1, modeCeiling: 'acceptEdits' } as const;
    const real = await forkSession(store, request, ids);
    if (!real.ok) throw new Error(real.reason);
    expect(real.session.mode).toBe('acceptEdits');
    const mutant = await loadMutant<{ forkSession: typeof forkSession }>(
      'forks',
      'fork.ts',
      'mode: lowerMode(source.mode, request.modeCeiling)',
      'mode: source.mode',
    );
    const bad = await mutant.forkSession(store, request, ids);
    if (!bad.ok) throw new Error(bad.reason);
    expect(bad.session.mode).toBe('bypass');
  });
});
