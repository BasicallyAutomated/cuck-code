/**
 * The Code tab's crew from the sessions transport (A2.7, src/app/code/session-crew.ts): a card's action answers with
 * the card as the action left it, and a `code.crew` event that overtook that answer (resuming lets a subagent finish
 * at once, so its `done` can arrive first) is newer and stays. Without that rule the bar showed a finished subagent as
 * still working for good (the app walk's resume step, tests/e2e/shell/code.crew.spec.ts).
 */
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { SubagentList, SubagentNode } from '../../../src/api/contract/index.ts';
import { useSessionCrew } from '../../../src/app/code/session-crew.ts';
import { createFakeApi, withApiEvents } from '../shell/harness.tsx';

afterEach(cleanup);

const node = (patch: Partial<SubagentNode>): SubagentNode => ({
  subagentId: 's1',
  sessionId: 's1',
  parentId: null,
  role: 'explorer',
  title: 'Survey',
  mode: 'ask',
  modelId: 'mock-fast',
  modelReason: 'fast: explore',
  status: 'working',
  doingNow: null,
  progress: null,
  queuePosition: null,
  machineId: null,
  costUsd: 0,
  startedAt: '2026-11-15T00:00:00.000Z',
  endedAt: null,
  supervisor: null,
  paused: false,
  checks: null,
  worker: null,
  ...patch,
});
const list = (member: SubagentNode): SubagentList => ({ data: [member], allowed: 6, workerSpend: null });

function setup() {
  let answer: (value: SubagentNode) => void = () => undefined;
  const { api, emit } = withApiEvents(
    createFakeApi({
      listCodeSubagents: () => Promise.resolve(list(node({ paused: true }))),
      actOnCodeSubagent: () =>
        new Promise<SubagentNode>((resolve) => {
          answer = resolve;
        }),
    }),
  );
  return {
    api,
    emit,
    answer: (value: SubagentNode) => {
      answer(value);
    },
  };
}

describe('a crew card action against the sessions transport', () => {
  it('keeps a code.crew event that arrived while the action was in flight', async () => {
    const { api, emit, answer } = setup();
    const { result } = renderHook(() => useSessionCrew(api, 'session-1'));
    await waitFor(() => {
      expect(result.current.snapshot?.members[0]?.paused).toBe(true);
    });
    act(() => {
      result.current.act({ kind: 'subagent', subagentId: 's1', op: 'resume' });
    });
    // The resumed subagent finishes before the answer comes back.
    act(() => {
      emit({ type: 'code.crew', sessionId: 'session-1', crew: list(node({ status: 'done', endedAt: 'x' })) });
    });
    await act(async () => {
      answer(node({ paused: false }));
      await Promise.resolve();
    });
    await waitFor(() => {
      expect(result.current.busyIds.size).toBe(0);
    });
    expect(result.current.snapshot?.members[0]?.status).toBe('done');
  });

  it('takes the answer when nothing newer arrived', async () => {
    const { api, answer } = setup();
    const { result } = renderHook(() => useSessionCrew(api, 'session-1'));
    await waitFor(() => {
      expect(result.current.snapshot?.members[0]?.paused).toBe(true);
    });
    act(() => {
      result.current.act({ kind: 'subagent', subagentId: 's1', op: 'resume' });
    });
    await act(async () => {
      answer(node({ paused: false }));
      await Promise.resolve();
    });
    await waitFor(() => {
      expect(result.current.snapshot?.members[0]?.paused).toBe(false);
    });
  });
});
