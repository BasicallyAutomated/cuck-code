/**
 * The in-process engine's own record (./local.ts, A2.2 local mode): runs recorded before a turn and forgotten at its
 * end, kept across a reopen of the same file (a relaunch), the journal's say on each (open, fresh, ended), the
 * journal-off mutant, and a drain on stop that waits for every tracked turn's runtime to pause.
 */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AgentRuntime } from '@cuckcode/agent-runtime';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openLocalEngine, setLocalJournalOff, type LocalEngine } from './local.ts';

describe('the local engine (A2.2, in-process)', () => {
  let dir: string;
  let clock = 1_000;
  const now = () => clock;
  let engine: LocalEngine;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'cc-local-engine-'));
    engine = openLocalEngine(join(dir, 'engine-journal.db'), now);
  });
  afterEach(async () => {
    setLocalJournalOff(false);
    await engine.stop();
    await rm(dir, { recursive: true, force: true });
  });

  it('records a run before its turn and forgets it at its end; a reopen of the file still has the open ones', async () => {
    expect(engine.begin({ sessionId: 's1', runKey: 'r1', input: 'go', choice: { modelId: 'm' } })).toBe(true);
    expect(engine.begin({ sessionId: 's2', runKey: 'r2', input: 'go', choice: null })).toBe(true);
    engine.end('s2', 'r2');
    expect(engine.runOf('s1')).toMatchObject({ runKey: 'r1', input: 'go', choice: { modelId: 'm' } });
    expect(engine.runOf('s2')).toBeNull();
    await engine.stop();
    engine = openLocalEngine(join(dir, 'engine-journal.db'), now);
    expect(engine.runs().map((run) => run.runKey)).toEqual(['r1']);
  });

  it('says from the journal whether a run is open, fresh (never started) or ended', async () => {
    engine.begin({ sessionId: 's1', runKey: 'r1', input: 'go', choice: null });
    const run = engine.runOf('s1');
    if (run === null) throw new Error('no run');
    expect(await engine.stateOf(run)).toBe('fresh');
    const journal = engine.journalFor('s1');
    if (journal === null) throw new Error('no journal');
    clock += 1;
    await journal.append(
      { kind: 'turn.started', sessionId: 's1', turnId: 't1', input: 'go', checkpointId: null },
      clock,
    );
    expect(await engine.stateOf(run)).toBe('open');
    expect((await journal.openTurns()).map((turn) => turn.turnId)).toEqual(['t1']);
    // The view is the session's: another session's open turn is not in it.
    const other = engine.journalFor('s2');
    expect(await other?.openTurns()).toEqual([]);
    await journal.append({ kind: 'turn.ended', sessionId: 's1', turnId: 't1', status: 'done', error: null }, clock);
    expect(await engine.stateOf(run)).toBe('ended');
  });

  it('mutant: with the journal off there is no journal and every run reads as fresh (it would run again)', async () => {
    setLocalJournalOff(true);
    expect(engine.journalFor('s1')).toBeNull();
    engine.begin({ sessionId: 's1', runKey: 'r1', input: 'go', choice: null });
    const run = engine.runOf('s1');
    if (run === null) throw new Error('no run');
    expect(await engine.stateOf(run)).toBe('fresh');
  });

  it('stop drains every tracked turn, refuses new runs meanwhile and keeps the open run for the next launch', async () => {
    engine.begin({ sessionId: 's1', runKey: 'r1', input: 'go', choice: null });
    let release: () => void = () => undefined;
    let drained = false;
    const work = new Promise<void>((resolve) => (release = resolve));
    const runtime = {
      drain: () => {
        drained = true;
        release();
        return work;
      },
    } as unknown as AgentRuntime;
    engine.track(runtime, work);
    const stopping = engine.stop();
    expect(engine.draining).toBe(true);
    expect(engine.begin({ sessionId: 's2', runKey: 'r2', input: 'go', choice: null })).toBe(false);
    await stopping;
    expect(drained).toBe(true);
    engine = openLocalEngine(join(dir, 'engine-journal.db'), now);
    expect(engine.runs().map((run) => run.runKey)).toEqual(['r1']);
  });
});
