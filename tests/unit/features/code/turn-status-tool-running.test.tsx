/**
 * The status line while a started tool call runs (2026-12-07, backlog silent-turn-nudge): "Running <tool>: <summary> ·
 * <elapsed>", timed from when this page heard the start, and only after the call has run 2 s (a fast call keeps the
 * plain line and never flashes). Negative controls: a call whose result is in does not say it; a card waiting for the
 * person says "Waiting for your approval" over it.
 */
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MessagePart, ReplyActivity } from '../../../../src/api/contract/index.ts';
import { t } from '../../../../src/copy/index.ts';
import { turnStatusOf } from '../../../../src/features/code/state/turn-status.ts';
import { TurnStatusLine } from '../../../../src/features/code/views/status/TurnStatus.tsx';

const START: ReplyActivity = {
  kind: 'running_tool',
  since: '2026-12-07T12:00:00.000Z',
  callId: 'c1',
  tool: 'run_tests',
  target: 'server/features',
  timeoutMs: 600_000,
};
const call: MessagePart = { type: 'tool_call', id: 'c1', name: 'run_tests', input: '{}' };
const result: MessagePart = { type: 'tool_result', toolCallId: 'c1', output: 'ok', isError: false };
const reply = (parts: MessagePart[]) => ({ parts, content: '' });

describe('a started tool call on the status line', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-07T12:00:00.000Z'));
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it('reads the tool, its summary and the elapsed time, but only after 2 s', () => {
    const status = turnStatusOf({
      message: reply([call]),
      activity: { value: START, receivedAt: Date.now() },
      waiting: 0,
    });
    expect(status.kind).toBe('toolRunning');
    render(<TurnStatusLine status={status} />);
    // A fast call: the plain line, no flash of the long one.
    expect(
      screen.getByText(String(t('code.agent.status.runningTool', { tool: 'run_tests', elapsed: '0:00' }))),
    ).toBeTruthy();
    act(() => {
      vi.advanceTimersByTime(3_000);
    });
    expect(
      screen.getByText(
        String(t('turnStatus.toolRunning', { tool: 'run_tests', target: 'server/features', elapsed: '0:03' })),
      ),
    ).toBeTruthy();
    expect(t('turnStatus.toolRunning', { tool: 'run_tests', target: 'a', elapsed: '1:20' })).toBe(
      'Running run_tests: a · 1:20',
    );
  });

  it('negative controls: a call with its result in, and a waiting card', () => {
    const activity = { value: START, receivedAt: 0 };
    expect(turnStatusOf({ message: reply([call, result]), activity, waiting: 0 }).kind).not.toBe('toolRunning');
    expect(turnStatusOf({ message: reply([call]), activity, waiting: 1 }).kind).toBe('approval');
  });
});
