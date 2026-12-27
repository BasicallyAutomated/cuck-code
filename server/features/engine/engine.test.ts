/**
 * The engine survives its own death (A2.2), as real processes on a real journal file:
 *
 *  - killed (SIGKILL) while a write runs: a new engine on the same file resumes the turn; the write that was cut off
 *    is reported to the model and NOT run again, the other write ran once, no step is lost or doubled;
 *  - negative control: the same kill with no journal of its own loses the turn (nothing resumes it);
 *  - drained (SIGTERM, an update): the turn pauses at the next step boundary with a checkpoint, the process exits
 *    cleanly, and the next engine finishes it;
 *  - the hub away: saves wait in memory and reach the hub's store when it answers again.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { SessionStorePort, Turn } from '@cuckcode/agent-runtime';
import { memorySessionStore, countingIds, manualClock } from '@cuckcode/agent-runtime/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { bufferedSessions } from './engine.ts';

const CHILD = fileURLToPath(new URL('./testing/engine-child.ts', import.meta.url));
const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function world(): string {
  const dir = mkdtempSync(join(tmpdir(), 'cc-engine-'));
  dirs.push(dir);
  return dir;
}

function run(dir: string, phase: 'start' | 'resume', env: Record<string, string> = {}): ChildProcess {
  return spawn(process.execPath, [CHILD, dir, phase], {
    env: { ...process.env, ...env },
    stdio: ['ignore', 'ignore', 'pipe'],
  });
}

const exited = (child: ChildProcess): Promise<number | null> =>
  new Promise((resolve) => {
    if (child.exitCode !== null || child.signalCode !== null) resolve(child.exitCode);
    else
      child.once('exit', (code) => {
        resolve(code);
      });
  });

const effects = (dir: string): string[] =>
  existsSync(join(dir, 'effects.log'))
    ? readFileSync(join(dir, 'effects.log'), 'utf8')
        .split('\n')
        .filter((line) => line !== '')
    : [];
const writes = (dir: string): string[] => effects(dir).filter((line) => line.startsWith('notes/'));

async function until(ready: () => boolean, ms = 20_000): Promise<void> {
  const end = Date.now() + ms;
  while (!ready()) {
    if (Date.now() > end) throw new Error('timed out waiting for the engine');
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

function result(dir: string): { phase: string; finished: Turn[]; drained: boolean } {
  return JSON.parse(readFileSync(join(dir, 'result.json'), 'utf8')) as {
    phase: string;
    finished: Turn[];
    drained: boolean;
  };
}

describe('the engine: restarts (A2.2)', () => {
  it('a kill mid-write: the next engine resumes from the journal, no step lost or doubled', async () => {
    const dir = world();
    const first = run(dir, 'start', { ENGINE_HANG: 'b' });
    await until(() => effects(dir).includes('hanging'));
    first.kill('SIGKILL');
    await exited(first);
    expect(writes(dir)).toEqual(['notes/a.md', 'notes/b.md']);

    const second = run(dir, 'resume');
    expect(await exited(second)).toBe(0);
    const [turn] = result(dir).finished;
    expect(turn?.status).toBe('done');
    // Each write ran exactly once: the cut-off one is not re-run.
    expect(writes(dir)).toEqual(['notes/a.md', 'notes/b.md']);
    const steps = turn?.steps ?? [];
    expect(steps.map((step) => step.index)).toEqual([...steps.keys()]);
    const tools = steps.flatMap((step) => (step.kind === 'tool' ? [step] : []));
    expect(tools.map((step) => step.call.id)).toEqual(['call-a', 'call-b']);
    expect(tools[0]?.outcome.ok).toBe(true);
    // The model was told the second write was cut off, and ended the turn after both results.
    expect(tools[1]?.outcome.ok).toBe(false);
    const last = steps.at(-1);
    expect(last?.kind === 'model' ? last.text : '').toBe('done after 2 results');
  });

  it('negative control: with no journal, the killed turn is lost (nothing resumes it)', async () => {
    const dir = world();
    const first = run(dir, 'start', { ENGINE_HANG: 'b', ENGINE_JOURNAL: 'off' });
    await until(() => effects(dir).includes('hanging'));
    first.kill('SIGKILL');
    await exited(first);
    const second = run(dir, 'resume', { ENGINE_JOURNAL: 'off' });
    expect(await exited(second)).toBe(0);
    expect(result(dir).finished).toEqual([]);
  });

  it('a drain (SIGTERM) pauses at the next step boundary with a checkpoint; the next engine finishes', async () => {
    const dir = world();
    const first = run(dir, 'start', { ENGINE_SLOW_MS: '400' });
    await until(() => writes(dir).length === 1);
    first.kill('SIGTERM');
    expect(await exited(first)).toBe(0);
    const paused = result(dir);
    expect(paused.drained).toBe(true);
    expect(paused.finished[0]?.status).toBe('running');
    const checkpoints = readFileSync(join(dir, 'checkpoints.log'), 'utf8').split('\n').filter(Boolean);
    expect(checkpoints.some((label) => label.endsWith(':drain'))).toBe(true);
    const ranBefore = writes(dir);

    const second = run(dir, 'resume');
    expect(await exited(second)).toBe(0);
    const [turn] = result(dir).finished;
    expect(turn?.status).toBe('done');
    expect(writes(dir)).toEqual(['notes/a.md', 'notes/b.md']);
    expect(ranBefore.length).toBeGreaterThanOrEqual(1);
    const tools = (turn?.steps ?? []).filter((step) => step.kind === 'tool');
    expect(tools.every((step) => step.outcome.ok)).toBe(true);
  });
});

describe('the hub away (A2.2)', () => {
  it('saves wait while the hub store fails and reach it on flush; a session read falls back to the last known', async () => {
    const clock = manualClock();
    const real = memorySessionStore(countingIds('s'), clock);
    let down = false;
    const guard = <T>(work: () => Promise<T>): Promise<T> =>
      down ? Promise.reject(new Error('the hub is unreachable')) : work();
    const hub: SessionStorePort = {
      createSession: (draft) => guard(() => real.createSession(draft)),
      getSession: (id) => guard(() => real.getSession(id)),
      updateSession: (id, patch) => guard(() => real.updateSession(id, patch)),
      listTurns: (id, options) => guard(() => real.listTurns(id, options)),
      saveTurn: (turn) => guard(() => real.saveTurn(turn)),
      listTripwires: (id) => guard(() => real.listTripwires(id)),
    };
    const store = bufferedSessions(hub);
    const session = await store.createSession({
      projectId: 'p',
      profile: 'code',
      mode: 'ask',
      title: 't',
      parentId: null,
      subagent: null,
    });
    down = true;
    const turn: Turn = {
      id: 't1',
      sessionId: session.id,
      status: 'done',
      input: 'x',
      steps: [],
      startedAt: 0,
      endedAt: 1,
      error: null,
    };
    await store.saveTurn(turn);
    expect((await store.updateSession(session.id, { status: 'idle' })).status).toBe('idle');
    expect((await store.getSession(session.id))?.id).toBe(session.id);
    expect(store.pending()).toBe(2);
    await expect(store.flush()).rejects.toThrow('unreachable');
    down = false;
    await store.flush();
    expect(store.pending()).toBe(0);
    expect(real.turns.get('t1')?.status).toBe('done');
  });
});
