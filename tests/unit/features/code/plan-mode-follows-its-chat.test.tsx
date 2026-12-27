/**
 * Approving a plan moves the plan's own chat out of Plan (backlog permission-mode-leaks-between-chats): when the person
 * switched to another chat before the server answered, the mode the answer carries stays off that other chat.
 */
import { act, cleanup, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ApiClient } from '../../../../src/api/index.ts';
import type { CodeSessionPlan } from '../../../../src/api/contract/index.ts';
import { workspaceKeys } from '../../../../src/features/code/queries.ts';
import type { AgentController, AgentState } from '../../../../src/features/code/state/agent.ts';
import { WorkspaceContext, type WorkspaceValue } from '../../../../src/features/code/state/workspace.ts';
import { usePlanReview } from '../../../../src/features/code/views/plan/usePlanReview.ts';
import { createTestServices, TestProviders } from '../../shell/harness.tsx';

afterEach(cleanup);

function setup() {
  let state = { status: 'ready', session: { id: 'A' }, messages: [] } as unknown as AgentState;
  const listeners = new Set<() => void>();
  const setMode = vi.fn(() => Promise.resolve());
  const agent = {
    state: () => state,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    setMode,
  } as unknown as AgentController;
  const open = (id: string) => {
    state = { ...state, session: { id } } as unknown as AgentState;
    for (const listener of listeners) listener();
  };
  let answer: (plan: CodeSessionPlan) => void = () => undefined;
  const acted: string[] = [];
  const api = new Proxy({} as ApiClient, {
    get: (_target, property) => {
      if (property === 'subscribe') return () => () => undefined;
      if (property === 'getCodeSessionPlan') return () => Promise.resolve({ plan: null });
      if (property === 'actOnCodeSessionPlan')
        return (sessionId: string) => {
          acted.push(sessionId);
          return new Promise<CodeSessionPlan>((resolve) => (answer = resolve));
        };
      return () => Promise.reject(new Error('not in this test'));
    },
  });
  const services = createTestServices({ api });
  const workspace = { agent, keys: workspaceKeys('p1', 'server') } as unknown as WorkspaceValue;
  const wrapper = ({ children }: { readonly children: ReactNode }) => (
    <TestProviders services={services}>
      <WorkspaceContext value={workspace}>{children}</WorkspaceContext>
    </TestProviders>
  );
  const hook = renderHook(() => usePlanReview(), { wrapper });
  return {
    hook,
    open,
    setMode,
    acted,
    answer: (plan: CodeSessionPlan) => {
      answer(plan);
    },
  };
}

describe('an approved plan’s mode follows its own chat', () => {
  it('the chat open when the server answers follows, as before', async () => {
    const { hook, setMode, acted, answer } = setup();
    let done: Promise<CodeSessionPlan> = Promise.resolve({ plan: null });
    act(() => {
      done = hook.result.current.actAsync({ action: 'approve', steps: 'all' });
    });
    await vi.waitFor(() => {
      expect(acted).toEqual(['A']);
    });
    answer({ plan: null, permissionMode: 'ask' });
    await act(() => done);
    expect(setMode).toHaveBeenCalledWith('ask');
  });

  it('a chat the person switched to meanwhile keeps its own mode', async () => {
    const { hook, open, setMode, acted, answer } = setup();
    let done: Promise<CodeSessionPlan> = Promise.resolve({ plan: null });
    act(() => {
      done = hook.result.current.actAsync({ action: 'approve', steps: 'all' });
    });
    await vi.waitFor(() => {
      expect(acted).toEqual(['A']);
    });
    act(() => {
      open('B');
    });
    answer({ plan: null, permissionMode: 'acceptEdits' });
    await act(() => done);
    expect(setMode).not.toHaveBeenCalled();
  });
});
