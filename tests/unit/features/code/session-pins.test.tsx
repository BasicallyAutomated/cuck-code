/**
 * Pinned sessions in the Code tab (2026-11-25), against the in-process mock backend: the open session's pin toggle (the desktop header and the phone's
 * header), the session picker putting pinned sessions first, the Chats rows' toggle, and the Pinned section across
 * projects (each row's project, "needs you" and running, Open and Unpin).
 */
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useEffect, useState } from 'react';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CodeProject, CodeSession, ListPinnedCodeSessionsResult } from '../../../../src/api/contract/index.ts';
import { createInProcessApiClient, type ApiClient, type ApiClientHandle } from '../../../../src/api/index.ts';
import type { MarkdownClient } from '../../../../src/app/markdown/index.ts';
import { codeWorkspaceSwitches } from '../../../../src/app/code/switches.ts';
import { t } from '../../../../src/copy/index.ts';
import { createServerWorkspace } from '../../../../src/features/code/backend/server-backend.ts';
import { CODE_CHAT_PARAM, CODE_PROJECT_PARAM } from '../../../../src/features/code/params.ts';
import { workspaceKeys } from '../../../../src/features/code/queries.ts';
import {
  createAgentController,
  rememberedSession,
  type AgentController,
} from '../../../../src/features/code/state/agent.ts';
import { WorkspaceContext, type WorkspaceValue } from '../../../../src/features/code/state/workspace.ts';
import { ChatsSection } from '../../../../src/features/code/views/chats/ChatsSection.tsx';
import { PhoneWorkspace } from '../../../../src/features/code/views/phone/PhoneWorkspace.tsx';
import { OpenSessionPin } from '../../../../src/features/code/views/sessions/OpenSessionPin.tsx';
import { pinnedFirst } from '../../../../src/features/code/views/sessions/pin-order.ts';
import { PinnedSection } from '../../../../src/features/code/views/sessions/PinnedSection.tsx';
import { pinsFromSessions } from '../../../../src/features/code/views/project-groups/queries.ts';
import { SessionPicker } from '../../../../src/features/code/views/sessions/SessionPicker.tsx';
import { SAMPLE_PROJECT_ID, SAMPLE_SESSION } from '../../../../src/mocks/code.mock.ts';
import { DEFAULT_SCENARIO } from '../../../../src/mocks/scenario.ts';
import { createFakeLayoutController, createTestServices, renderRoutes, TestProviders } from '../../shell/harness.tsx';

const handles: ApiClientHandle[] = [];
afterEach(() => {
  cleanup();
  for (const handle of handles.splice(0)) handle.dispose();
});

function mockApi(): ApiClientHandle {
  const handle = createInProcessApiClient({
    scenario: DEFAULT_SCENARIO,
    seed: 1,
    deltaSink: () => undefined,
    latencyScale: 0,
  });
  handles.push(handle);
  return handle;
}

const controllerOf = (api: ApiClient): AgentController =>
  createAgentController({
    api,
    backend: createServerWorkspace({ api, projectId: SAMPLE_PROJECT_ID, languageServer: true }),
    markdown: { openStream: vi.fn(), closeStream: vi.fn(), renderMessages: vi.fn(() => Promise.resolve()) },
    switches: codeWorkspaceSwitches('web'),
    permissionMode: 'ask',
  });

const session = (id: string, pinnedAt: string | null, extra: Partial<CodeSession> = {}): CodeSession => ({
  ...SAMPLE_SESSION,
  id,
  title: id,
  pinnedAt,
  ...extra,
});

describe('pinned first', () => {
  it('puts pinned sessions first, the newest pin first, and keeps the rest in the order given', () => {
    const list = [
      session('a', null),
      session('b', '2026-11-25T10:00:00.000Z'),
      session('c', null),
      session('d', '2026-11-25T11:00:00.000Z'),
    ];
    expect(pinnedFirst(list).map((one) => one.id)).toEqual(['d', 'b', 'a', 'c']);
    // A server older than the field: no pins, the order unchanged.
    expect(pinnedFirst([session('x', null), session('y', null)]).map((one) => one.id)).toEqual(['x', 'y']);
  });
});

describe('the open session’s pin toggle', () => {
  it('pins and unpins the open session on the server, and says which it does', async () => {
    const handle = mockApi();
    const api = handle.client;
    const agent = controllerOf(api);
    await agent.start();
    const id = agent.state().session?.id ?? '';
    const update = vi.spyOn(api, 'updateCodeSession');
    render(
      <TestProviders services={createTestServices({ api, apiHandle: handle })}>
        <OpenSessionPin agent={agent} />
      </TestProviders>,
    );
    const user = userEvent.setup();
    const pin = await screen.findByRole('button', { name: t('code.agent.sessions.pin') });
    expect(pin).toHaveAttribute('aria-pressed', 'false');
    await user.click(pin);
    expect(update).toHaveBeenCalledWith(id, { pinned: true });
    const unpin = await screen.findByRole('button', { name: t('code.agent.sessions.unpin') });
    expect(unpin).toHaveAttribute('aria-pressed', 'true');
    expect((await api.getCodeSession(id)).pinnedAt).toEqual(expect.any(String));
    await user.click(unpin);
    expect(update).toHaveBeenLastCalledWith(id, { pinned: false });
    expect(await screen.findByRole('button', { name: t('code.agent.sessions.pin') })).toBeTruthy();
    expect((await api.getCodeSession(id)).pinnedAt).toBeNull();
    agent.dispose();
  });
});

describe('the session picker', () => {
  it('lists pinned sessions first, marked', async () => {
    const handle = mockApi();
    const api = handle.client;
    const older = await api.startCodeSession(SAMPLE_PROJECT_ID, { toolHost: 'server', title: 'Older work' });
    await api.startCodeSession(SAMPLE_PROJECT_ID, { toolHost: 'server', title: 'Newer work' });
    await api.updateCodeSession(older.id, { pinned: true });
    const agent = controllerOf(api);
    await agent.start();
    const open = agent.state().session;
    expect(open).not.toBeNull();
    if (open === null) return;
    render(
      <TestProviders services={createTestServices({ api, apiHandle: handle })}>
        <SessionPicker agent={agent} session={open} running={false} />
      </TestProviders>,
    );
    const picker = await screen.findByRole('combobox', { name: t('code.agent.sessions.label') });
    await waitFor(() => {
      expect(picker.querySelectorAll('option').length).toBeGreaterThan(2);
    });
    const first = picker.querySelector('option');
    expect(first?.getAttribute('value')).toBe(older.id);
    expect(first?.textContent).toContain(t('code.agent.sessions.pinnedMark').trim());
    expect(first?.textContent).toContain('Older work');
    // Only the pinned one is marked.
    const marked = [...picker.querySelectorAll('option')].filter((option) =>
      option.textContent.includes(t('code.agent.sessions.pinnedMark').trim()),
    );
    expect(marked).toHaveLength(1);
    agent.dispose();
  });
});

describe('the Chats list', () => {
  it('pins a chat from its row, and lists it first', async () => {
    const handle = mockApi();
    const api = handle.client;
    const first = await api.startProjectlessChat({ title: 'First chat' });
    await api.startProjectlessChat({ title: 'Second chat' });
    render(
      <TestProviders services={createTestServices({ api, apiHandle: handle })}>
        <MemoryRouter>
          <ChatsSection />
        </MemoryRouter>
      </TestProviders>,
    );
    const rows = async () =>
      (await screen.findAllByRole('button', { name: /^Open / }))
        .map((button) => button.textContent)
        // The imported conversations the mock holds (one chat, 17c) sort by their own dates: only these two are compared.
        .filter(
          (name) =>
            name === t('code.chats.open', { title: 'First chat' }) ||
            name === t('code.chats.open', { title: 'Second chat' }),
        );
    await waitFor(async () => {
      expect(await rows()).toEqual([
        t('code.chats.open', { title: 'Second chat' }),
        t('code.chats.open', { title: 'First chat' }),
      ]);
    });
    await userEvent
      .setup()
      .click(screen.getByRole('button', { name: t('code.pinned.pinNamed', { title: 'First chat' }) }));
    expect((await api.getCodeSession(first.id)).pinnedAt).toEqual(expect.any(String));
    await waitFor(async () => {
      expect(await rows()).toEqual([
        t('code.chats.open', { title: 'First chat' }),
        t('code.chats.open', { title: 'Second chat' }),
      ]);
    });
    expect(screen.getByRole('button', { name: t('code.pinned.unpinNamed', { title: 'First chat' }) })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  });
});

describe('the Pinned section', () => {
  it('says nothing is pinned, then lists pins across projects and chats with where each lives', async () => {
    const handle = mockApi();
    const api = handle.client;
    const services = createTestServices({ api, apiHandle: handle });
    const { unmount } = renderRoutes([{ path: '/code', element: <PinnedSection /> }], {
      services,
      initialEntries: ['/code'],
    });
    expect(await screen.findByText(t('code.pinned.empty'))).toBeTruthy();
    unmount();

    const other = await api.createCodeProject({ name: 'Website', source: { kind: 'empty' } });
    const inSample = await api.startCodeSession(SAMPLE_PROJECT_ID, { toolHost: 'server', title: 'Fix the tests' });
    const inOther = await api.startCodeSession(other.id, { toolHost: 'server', title: 'New landing page' });
    const chat = await api.startProjectlessChat({ title: 'Trip ideas' });
    await api.startCodeSession(other.id, { toolHost: 'server', title: 'Not pinned' });
    await api.updateCodeSession(inSample.id, { pinned: true });
    await api.updateCodeSession(chat.id, { pinned: true });
    await api.updateCodeSession(inOther.id, { pinned: true });
    // A fresh page (its own query cache): the pins as the server now has them.
    const { router } = renderRoutes([{ path: '/code', element: <PinnedSection /> }], {
      services: createTestServices({ api, apiHandle: handle }),
      initialEntries: ['/code'],
    });
    const region = await screen.findByRole('list', { name: t('code.pinned.regionLabel') });
    const items = await rowsOf(region);
    expect(items).toHaveLength(3);
    // The newest pin first; each row says where it lives.
    expect(items[0]?.textContent).toContain('New landing page');
    expect(items[0]?.textContent).toContain('Website');
    expect(items[1]?.textContent).toContain('Trip ideas');
    expect(items[1]?.textContent).toContain(t('code.pinned.chat'));
    expect(items[2]?.textContent).toContain('Fix the tests');
    expect(screen.queryByText('Not pinned')).toBeNull();

    // Open: a project's session becomes the one the project opens with, then the project opens.
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: t('code.pinned.open', { title: 'New landing page' }) }));
    await waitFor(() => {
      expect(new URLSearchParams(router.state.location.search).get(CODE_PROJECT_PARAM)).toBe(other.id);
    });
    expect(rememberedSession(other.id)).toBe(inOther.id);
    await user.click(screen.getByRole('button', { name: t('code.pinned.open', { title: 'Trip ideas' }) }));
    await waitFor(() => {
      expect(new URLSearchParams(router.state.location.search).get(CODE_CHAT_PARAM)).toBe(chat.id);
    });

    // Unpin: the row goes.
    await user.click(screen.getByRole('button', { name: t('code.pinned.unpinNamed', { title: 'Fix the tests' }) }));
    await waitFor(() => {
      expect(within(region).queryByText('Fix the tests')).toBeNull();
    });
    expect((await api.getCodeSession(inSample.id)).pinnedAt).toBeNull();
  });

  it('says which pinned session needs the person and which is running', async () => {
    const handle = mockApi();
    const api = handle.client;
    const answer: ListPinnedCodeSessionsResult = {
      sessions: [
        { session: session('Waiting one', '2026-11-25T12:00:00.000Z', { status: 'waiting' }), projectName: 'Shop' },
        { session: session('Busy one', '2026-11-25T11:00:00.000Z', { status: 'running' }), projectName: 'Shop' },
        { session: session('Quiet one', '2026-11-25T10:00:00.000Z'), projectName: 'Shop' },
      ],
    };
    // The section reads every pin (`listCodePins`); these are session pins, as the older endpoint would list them.
    vi.spyOn(api, 'listCodePins').mockResolvedValue(pinsFromSessions(answer));
    renderRoutes([{ path: '/code', element: <PinnedSection /> }], {
      services: createTestServices({ api, apiHandle: handle }),
      initialEntries: ['/code'],
    });
    const region = await screen.findByRole('list', { name: t('code.pinned.regionLabel') });
    const items = await rowsOf(region);
    expect(items[0]?.textContent).toContain(t('code.pinned.needsYou'));
    expect(items[0]?.textContent).not.toContain(t('code.pinned.running'));
    expect(items[1]?.textContent).toContain(t('code.pinned.running'));
    expect(items[2]?.textContent).not.toContain(t('code.pinned.running'));
    expect(items[2]?.textContent).not.toContain(t('code.pinned.needsYou'));
  });
});

/** The list's own rows (a row's facts are a list of their own). */
async function rowsOf(region: HTMLElement): Promise<readonly Element[]> {
  return waitFor(() => {
    const rows = [...region.querySelectorAll(':scope > li')];
    expect(rows.length).toBeGreaterThan(0);
    return rows;
  });
}

/** As WorkspaceView on a phone: one controller, started on mount. */
function PhoneView({ api, onAgent }: { readonly api: ApiClient; readonly onAgent: (agent: AgentController) => void }) {
  const [agent] = useState(() => controllerOf(api));
  useEffect(() => {
    onAgent(agent);
    void agent.start();
    return () => {
      agent.dispose();
    };
  }, [agent, onAgent]);
  const workspace = {
    project: { id: SAMPLE_PROJECT_ID, name: 'Sample' } as unknown as CodeProject,
    backend: createServerWorkspace({ api, projectId: SAMPLE_PROJECT_ID, languageServer: true }),
    switches: codeWorkspaceSwitches('web'),
    keys: workspaceKeys(SAMPLE_PROJECT_ID, 'server'),
    agent,
    editor: { entries: [], activeId: null, close: () => undefined },
    refresh: vi.fn(),
    openFile: () => undefined,
  } as unknown as WorkspaceValue;
  return (
    <WorkspaceContext value={workspace}>
      <PhoneWorkspace renderHeader={(actions) => <header aria-label="phone header">{actions}</header>} />
    </WorkspaceContext>
  );
}

describe('the phone', () => {
  it('carries the open session’s pin in its header', async () => {
    // jsdom has no visual viewport (the phone session sizes itself by it).
    vi.stubGlobal('visualViewport', Object.assign(new EventTarget(), { height: 800, offsetTop: 0, width: 400 }));
    const handle = mockApi();
    const api = handle.client;
    const services = createTestServices({
      api,
      apiHandle: handle,
      markdown: { store: { get: () => undefined, subscribe: () => () => undefined } } as unknown as MarkdownClient,
    });
    let agent: AgentController | null = null;
    render(
      <TestProviders services={services} layout={createFakeLayoutController('compact')}>
        <MemoryRouter>
          <PhoneView
            api={api}
            onAgent={(made) => {
              agent = made;
            }}
          />
        </MemoryRouter>
      </TestProviders>,
    );
    const header = await screen.findByRole('banner', { name: 'phone header' });
    const pin = await within(header).findByRole('button', { name: t('code.agent.sessions.pin') });
    await userEvent.setup().click(pin);
    expect(await within(header).findByRole('button', { name: t('code.agent.sessions.unpin') })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    const id = (agent as AgentController | null)?.state().session?.id ?? '';
    expect((await api.getCodeSession(id)).pinnedAt).toEqual(expect.any(String));
    vi.unstubAllGlobals();
  });
});
