/**
 * The live registry knows which tool call is in flight (the runtime's `running_tool` activity) until that call's step
 * arrives, so the supervisor's snapshot can say `toolRunningSince` / `toolTimeoutMs` (backlog supervisor-false-stall).
 * Negative controls: a finished call, an ended turn and another session's call are not in flight.
 */
import type { Step } from '@cuckcode/agent-runtime';
import { describe, expect, it } from 'vitest';
import type { AppServices } from '../../core/module.ts';
import { LiveTurns } from './live.ts';

const OWNER = { userId: 'u', orgId: null };
const quiet = { warn: () => undefined } as unknown as AppServices['log'];

const start = (live: LiveTurns, callId: string, at: number, timeoutMs: number | null): void => {
  live.emit('run', {
    type: 'activity',
    turnId: 'run',
    activity: { kind: 'running_tool', at, callId, tool: 'run_command', target: 'npm test', timeoutMs },
  });
};
const finish = (live: LiveTurns, callId: string): void => {
  const step = {
    kind: 'tool',
    index: 1,
    call: { id: callId, name: 'run_command', input: {} },
    outcome: { ok: true, value: {} },
  } as unknown as Step;
  live.emit('run', { type: 'step', turnId: 'run', step });
};

describe('LiveTurns.toolInFlight', () => {
  const world = () => {
    const live = new LiveTurns({ log: quiet } as unknown as AppServices, () => Promise.resolve());
    live.open('run', 's1', OWNER);
    return live;
  };

  it('reports the oldest started call with its timeout, until its step arrives', () => {
    const live = world();
    expect(live.toolInFlight('s1')).toBeNull();
    start(live, 'a', 2_000, 60_000);
    start(live, 'b', 1_000, null);
    expect(live.toolInFlight('s1')).toEqual({ since: 1_000, timeoutMs: null });
    finish(live, 'b');
    expect(live.toolInFlight('s1')).toEqual({ since: 2_000, timeoutMs: 60_000 });
    finish(live, 'a');
    expect(live.toolInFlight('s1')).toBeNull();
  });

  it('negative controls: another session sees none, and an ended turn has none', () => {
    const live = world();
    start(live, 'a', 1_000, 5_000);
    expect(live.toolInFlight('other')).toBeNull();
    live.end('run');
    expect(live.toolInFlight('s1')).toBeNull();
  });
});
