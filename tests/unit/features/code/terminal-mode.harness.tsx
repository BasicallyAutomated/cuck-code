/**
 * The chat panels as terminal mode's tests render them (./terminal-mode.test.tsx, ./terminal-mode-off.test.tsx): the
 * desk's AgentPanel or the phone's PhoneChat over the mock backend (its terminal runs no program) and a fake session
 * controller whose `open` (the chat's reload) is a spy.
 */
import { render } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { vi } from 'vitest';
import { createInProcessApiClient, type ApiClientHandle } from '../../../../src/api/index.ts';
import type { CodeProject, Message } from '../../../../src/api/contract/index.ts';
import type { MarkdownClient } from '../../../../src/app/markdown/index.ts';
import { SAMPLE_PROJECT_ID, SAMPLE_SESSION_ID } from '../../../../src/mocks/code.mock.ts';
import { workspaceKeys } from '../../../../src/features/code/queries.ts';
import type { AgentController, AgentState } from '../../../../src/features/code/state/agent.ts';
import { WorkspaceContext, type WorkspaceValue } from '../../../../src/features/code/state/workspace.ts';
import { AgentPanel } from '../../../../src/features/code/views/AgentPanel.tsx';
import { PhoneChat } from '../../../../src/features/code/views/phone/PhoneChat.tsx';
import { createFakeLayoutController, createTestServices, TestProviders } from '../../shell/harness.tsx';
import { codeWorkspaceSwitches } from '../../../../src/app/code/switches.ts';

/** Each render's API handle, disposed by the test's afterEach. */
export const handles: ApiClientHandle[] = [];

const MESSAGES: Message[] = [
  {
    id: 'u1',
    conversationId: SAMPLE_SESSION_ID,
    role: 'user',
    content: 'Fix the cache',
    status: 'complete',
    position: 1,
    createdAt: '2026-09-30T15:00:00.000Z',
  },
];

/** `before`: what to do with the API client before anything renders (a spy). */
export function setup(view: 'desk' | 'phone', before: (api: ApiClientHandle['client']) => void = () => undefined) {
  const handle = createInProcessApiClient({
    scenario: { global: 'populated', endpoints: {} },
    seed: 1,
    deltaSink: () => undefined,
    latencyScale: 0,
  });
  handles.push(handle);
  before(handle.client);
  const state = {
    status: 'ready',
    error: null,
    session: {
      id: SAMPLE_SESSION_ID,
      toolHost: 'server',
      permissionMode: 'ask',
      status: 'open',
      title: '',
      updatedAt: '2026-11-28T00:00:00.000Z',
    },
    messages: MESSAGES,
    hostPrompts: [],
    running: false,
    busyIds: new Set<string>(),
    outputs: {},
    turnError: null,
    modeRefused: null,
    notice: null,
    choice: { modelId: null, effort: null },
    prefill: null,
    older: null,
    loadingOlder: false,
    olderError: null,
    steers: [],
    reattached: null,
    reconnecting: false,
  } as unknown as AgentState;
  const open = vi.fn(() => Promise.resolve());
  const agent = {
    state: () => state,
    subscribe: () => () => undefined,
    open,
    stop: vi.fn(),
    clearPrefill: vi.fn(),
    send: vi.fn(),
    start: vi.fn(),
  } as unknown as AgentController;
  const workspace = {
    project: { id: SAMPLE_PROJECT_ID, name: 'Shop' } as unknown as CodeProject,
    backend: { kind: 'server', projectId: SAMPLE_PROJECT_ID, toolHost: 'server' },
    keys: workspaceKeys(SAMPLE_PROJECT_ID, 'server'),
    agent,
    editor: { entries: [] },
    refresh: vi.fn(),
    openFile: () => undefined,
    switches: codeWorkspaceSwitches('web'),
  } as unknown as WorkspaceValue;
  const services = createTestServices({
    api: handle.client,
    apiHandle: handle,
    markdown: { store: { get: () => undefined, subscribe: () => () => undefined } } as unknown as MarkdownClient,
  });
  render(
    <TestProviders services={services} layout={createFakeLayoutController(view === 'phone' ? 'compact' : 'expanded')}>
      <MemoryRouter>
        <WorkspaceContext value={workspace}>
          {view === 'desk' ? <AgentPanel /> : <PhoneChat onViewDiff={() => undefined} />}
        </WorkspaceContext>
      </MemoryRouter>
    </TestProviders>,
  );
  return { open, api: handle.client };
}
