/**
 * Message rows through MessageFrame: the Code tab's chat rows (src/app/chat-surface/ChatMessage.tsx, one-chat step 4)
 * follow the `showTimestamps` and `compactMessages` settings and the quiet bar.
 *
 * Test update (one chat, step 17, owner-approved): the cases on the Chat tab's old assistant rows (ChatTimeline's
 * MessageRow) went with those rows; the Chat tab's chats are these rows now.
 */
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createInProcessApiClient } from '../../../src/api/index.ts';
import type { CodeProject, Message } from '../../../src/api/contract/index.ts';
import { codeWorkspaceSwitches } from '../../../src/app/code/switches.ts';
import type { MarkdownClient } from '../../../src/app/markdown/index.ts';
import { workspaceKeys } from '../../../src/features/code/queries.ts';
import type { AgentController, AgentState } from '../../../src/features/code/state/agent.ts';
import { WorkspaceContext, type WorkspaceValue } from '../../../src/features/code/state/workspace.ts';
import { AgentPanel } from '../../../src/features/code/views/AgentPanel.tsx';
import { SAMPLE_PROJECT_ID, SAMPLE_SESSION_ID } from '../../../src/mocks/code.mock.ts';
import frameStyles from '../../../packages/chat-ui/src/MessageFrame/MessageFrame.module.css';
import { createFakeLayoutController, createTestServices, TestProviders } from '../shell/harness.tsx';
import hidden from '@cuckcode/ui/internal/primitives/visually-hidden.module.css';
import { disposeChatTestEnvs, stubJsdomScrollerHeight } from './harness.tsx';

stubJsdomScrollerHeight();

afterEach(() => {
  cleanup();
  disposeChatTestEnvs();
});

/** The Code tab's chat (the desk's AgentPanel) over a fake session with two turns, under the given settings. */
async function mountCodeChat(general: { readonly compactMessages: boolean; readonly showTimestamps: boolean }) {
  const handle = createInProcessApiClient({
    scenario: { global: 'populated', endpoints: {} },
    seed: 1,
    deltaSink: () => undefined,
    latencyScale: 0,
  });
  const settings = await handle.client.getSettings();
  const api = {
    ...handle.client,
    getSettings: () => Promise.resolve({ ...settings, general: { ...settings.general, ...general } }),
  };
  const message = (id: string, role: Message['role'], content: string): Message => ({
    id,
    conversationId: SAMPLE_SESSION_ID,
    role,
    content,
    status: 'complete',
    position: 1,
    createdAt: '2026-12-09T08:00:00.000Z',
  });
  const state = {
    status: 'ready',
    error: null,
    session: { id: SAMPLE_SESSION_ID, toolHost: 'server', permissionMode: 'ask', status: 'open', title: '' },
    messages: [
      message('u1', 'user', 'Fix the cache'),
      message('a1', 'assistant', 'Done.'),
      message('u2', 'user', 'Now the tests'),
      message('a2', 'assistant', 'They pass.'),
    ],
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
  const agent = {
    state: () => state,
    subscribe: () => () => undefined,
    clearPrefill: vi.fn(),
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
  render(
    <TestProviders
      services={createTestServices({
        api,
        apiHandle: handle,
        markdown: { store: { get: () => undefined, subscribe: () => () => undefined } } as unknown as MarkdownClient,
      })}
      layout={createFakeLayoutController('expanded')}
    >
      <MemoryRouter>
        <WorkspaceContext value={workspace}>
          <AgentPanel />
        </WorkspaceContext>
      </MemoryRouter>
    </TestProviders>,
  );
  await screen.findByText('They pass.');
  return handle;
}

const frames = (): HTMLElement[] => [...document.querySelectorAll<HTMLElement>('[data-ui="message-frame"]')];
const barOf = (frame: HTMLElement): HTMLElement | null => frame.querySelector(':scope > div:last-child');

describe('the Code tab’s chat rows and the settings', () => {
  it('compact without timestamps: tighter rows, each time only for assistive technology', async () => {
    const handle = await mountCodeChat({ compactMessages: true, showTimestamps: false });
    await vi.waitFor(() => {
      expect(frames()[0]).toHaveClass(frameStyles['compact'] ?? 'compact');
    });
    for (const frame of frames()) {
      expect(frame).toHaveClass(frameStyles['compact'] ?? 'compact');
      expect(frame.querySelector('time')?.parentElement).toHaveClass(hidden['visually-hidden'] ?? '');
    }
    handle.dispose();
  });

  it('comfortable with timestamps; older rows’ bars are quiet, the newest reply’s stays in view', async () => {
    const handle = await mountCodeChat({ compactMessages: false, showTimestamps: true });
    await vi.waitFor(() => {
      expect(frames()[0]?.querySelector('time')?.parentElement).not.toHaveClass(hidden['visually-hidden'] ?? '');
    });
    const all = frames();
    expect(all).toHaveLength(4);
    for (const frame of all) expect(frame).not.toHaveClass(frameStyles['compact'] ?? 'compact');
    const quiet = frameStyles['quiet'] ?? 'quiet';
    expect(all.slice(0, -1).every((frame) => barOf(frame)?.classList.contains(quiet))).toBe(true);
    expect(barOf(all.at(-1) as HTMLElement)).not.toHaveClass(quiet);
    handle.dispose();
  });
});
