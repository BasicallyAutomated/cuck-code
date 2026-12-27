/**
 * A tool call still running after RUNNING_TOOL_NOTICE_MS tells the page (2026-12-07, backlog silent-turn-nudge): an
 * `activity` event of kind `running_tool` (tool, a short summary of its argument, how long it may run, when it began),
 * so a long silent call reads "Running <tool>: <summary> · <elapsed>". A fast call says nothing (a turn's events stay as
 * they were); a refused call never starts.
 */
import { describe, expect, it, vi } from 'vitest';
import {
  CODE_PROFILE,
  ceilingFor,
  createRuntime,
  type RuntimeEvent,
  type SurfaceProfile,
} from '@cuckcode/agent-runtime';
import { done, fakePorts, manualClock, scriptedModel } from '@cuckcode/agent-runtime/testing';
import { RUNNING_TOOL_NOTICE_MS, startSummary, timeoutOf } from '../../../packages/agent-runtime/src/loop/tool-step.ts';
import { jsonSchemaOf, noteTools, person, type Effects } from './support.ts';

const PROFILE: SurfaceProfile = { ...CODE_PROFILE, toolFolders: ['local'], maxStepsPerTurn: 20 };
const ceiling = ceilingFor({ has: () => false });

const isStart = (event: RuntimeEvent): boolean => event.type === 'activity' && event.activity?.kind === 'running_tool';

/** Runs one write_note turn; `slow`: the write hangs, the clock passes the notice, then the turn is stopped. */
async function events(mode: 'acceptEdits' | 'plan', slow = false): Promise<RuntimeEvent[]> {
  const effects: Effects = { writes: [], hangNext: slow };
  const model = scriptedModel([
    [{ type: 'tool_use', id: 'c1', name: 'write_note', input: { path: 'a.md' } }, done('tool_use')],
    [{ type: 'text.delta', text: 'done' }, done('end_turn')],
  ]);
  const clock = manualClock(1_000);
  const runtime = createRuntime(fakePorts({ model, clock }), PROFILE, {
    jsonSchemaOf,
    extraToolSets: [noteTools(effects)],
  });
  const session = await runtime.createSession({ projectId: 'p', title: 't', mode, ceiling });
  const io = person();
  const seen: RuntimeEvent[] = [];
  const original = io.emit.bind(io);
  io.emit = (event) => {
    seen.push(event);
    original(event);
  };
  const stop = new AbortController();
  const turn = runtime.runTurn(session.id, 'write a note', io, stop.signal).catch(() => undefined);
  if (slow) {
    // The write has begun (and hangs): time passes the notice, then the person stops the turn.
    await vi.waitFor(() => {
      expect(effects.writes).toEqual(['a.md']);
    });
    clock.advance(RUNNING_TOOL_NOTICE_MS);
    await vi.waitFor(() => {
      expect(seen.some(isStart)).toBe(true);
    });
    stop.abort();
  }
  await turn;
  return seen;
}

describe('the tool-start event', () => {
  it('is told once a call has run past the notice, with the tool, its target and when it began', async () => {
    const seen = await events('acceptEdits', true);
    const start = seen.find(isStart);
    expect(start?.type === 'activity' ? start.activity : null).toMatchObject({
      kind: 'running_tool',
      at: 1_000,
      callId: 'c1',
      tool: 'write_note',
      target: 'a.md',
      timeoutMs: null,
    });
  });

  it('a fast call says nothing: its turn’s events are as before', async () => {
    const seen = await events('acceptEdits');
    expect(seen.some((event) => event.type === 'step' && event.step.kind === 'tool')).toBe(true);
    expect(seen.some(isStart)).toBe(false);
  });

  it('negative control: a call the mode refuses never starts', async () => {
    const seen = await events('plan');
    expect(seen.some(isStart)).toBe(false);
  });

  it('reads the call’s own timeout and shortens a long summary', () => {
    expect(timeoutOf({ timeoutMs: 30_000 })).toBe(30_000);
    expect(timeoutOf({ timeout_seconds: 60 })).toBe(60_000);
    expect(timeoutOf({ command: 'x' })).toBeNull();
    expect(timeoutOf('x')).toBeNull();
    expect(startSummary(`npm  test\n${'x'.repeat(200)}`).length).toBe(80);
  });
});
