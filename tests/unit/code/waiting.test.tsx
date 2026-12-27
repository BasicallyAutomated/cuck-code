/**
 * "Waiting for you" (the Code tab's agent panel, the phone chat and the hosted build): the status line with its three
 * answers and the reviewer's reason, the elapsed time, the reviewer's own wait, the "(!)" title, the badge in the
 * session list, the alert when the person is not looking, and the hosted build's variant.
 */
import { act, cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AgentPartView } from '@cuckcode/ui';
import type { CodeSession, Message, PermissionRequestPart } from '../../../src/api/contract/index.ts';
import { t } from '../../../src/copy/index.ts';
import type { AgentController, AgentState } from '../../../src/features/code/state/agent.ts';
import { SessionPicker } from '../../../src/features/code/views/sessions/SessionPicker.tsx';
import { WaitingBar } from '../../../src/features/code/views/waiting/WaitingBar.tsx';
import { resetAlertedForTests } from '../../../src/features/code/views/waiting/use-waiting.ts';
import { elapsedText, markTitle, oneLine, unmarkTitle } from '../../../src/features/code/views/waiting/waiting.ts';
import { createHubPlatform, type HubBridgeEnvironment } from '../../../src/platform/hub.ts';
import { createFakeApi, createFakePlatform, createTestServices, TestProviders } from '../shell/harness.tsx';

const toast = vi.hoisted(() => ({ show: vi.fn() }));
vi.mock('@cuckcode/ui', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@cuckcode/ui')>()),
  useToast: () => toast,
}));

const COMMAND = 'sudo firewall-cmd --add-port=8080/tcp';
let ids = 0;

function permission(patch: Partial<PermissionRequestPart> = {}): PermissionRequestPart {
  ids += 1;
  return {
    type: 'permission_request',
    id: `perm-${String(ids)}`,
    action: 'execute',
    tool: 'cmd.run',
    target: COMMAND,
    cwd: '.',
    sessionRule: 'sudo firewall-cmd:*',
    options: ['allow_once', 'allow_session', 'deny'],
    status: 'pending',
    decision: null,
    ...patch,
  };
}

const session = (patch: Partial<CodeSession> = {}): CodeSession =>
  ({
    id: 's-1',
    projectId: 'p-1',
    title: 'Open the port',
    permissionMode: 'auto',
    toolHost: 'server',
    toolsets: [],
    status: 'running',
    rules: { commands: [], edits: false, vcs: [] },
    messageCount: 2,
    updatedAt: '2026-11-25T06:10:00Z',
    ...patch,
  }) as unknown as CodeSession;

function reply(parts: Message['parts']): Message {
  return {
    id: 'm-1',
    role: 'assistant',
    content: '',
    status: 'complete',
    createdAt: '2026-11-25T06:10:00Z',
    parts,
  } as Message;
}

function fakeAgent(patch: Partial<AgentState>) {
  let state: AgentState = {
    status: 'ready',
    error: null,
    questionDrafts: {},
    session: session(),
    messages: [],
    hostPrompts: [],
    running: true,
    busyIds: new Set(),
    outputs: {},
    turnError: null,
    notice: null,
    modeRefused: null,
    choice: { modelId: null, effort: null },
    prefill: null,
    activity: null,
    older: null,
    loadingOlder: false,
    olderError: null,
    steers: [],
    reattached: null,
    reconnecting: false,
    ...patch,
  };
  const listeners = new Set<() => void>();
  const act = vi.fn(() => Promise.resolve());
  const agent = {
    state: () => state,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    act,
  } as unknown as AgentController;
  return {
    agent,
    act,
    set: (next: Partial<AgentState>): void => {
      state = { ...state, ...next };
      for (const listener of listeners) listener();
    },
  };
}

function show(agent: AgentController, services = createTestServices()) {
  return render(
    <TestProviders services={services}>
      <WaitingBar agent={agent} />
    </TestProviders>,
  );
}

let originalTitle = '';
beforeEach(() => {
  resetAlertedForTests();
  toast.show.mockClear();
  originalTitle = document.title;
  document.title = 'Cuck Code';
  vi.spyOn(document, 'hasFocus').mockReturnValue(true);
});
afterEach(() => {
  cleanup();
  document.title = originalTitle;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('the status line', () => {
  it('names the command, shows the reviewer’s reason, the elapsed time and the three answers', async () => {
    const part = permission({ reason: 'it opens a firewall port' });
    const { agent, act: onAct } = fakeAgent({ messages: [reply([part])] });
    show(agent);
    const bar = screen.getByRole('region', { name: t('code.agent.waiting.region') });
    expect(within(bar).getByText(t('code.agent.waiting.line', { command: COMMAND }))).toBeInTheDocument();
    expect(
      within(bar).getByText(t('code.agent.waiting.reason', { reason: 'it opens a firewall port' })),
    ).toBeInTheDocument();
    expect(within(bar).getByText(t('code.agent.waiting.elapsed', { time: '0s' }))).toBeInTheDocument();
    const buttons = within(bar)
      .getAllByRole('button')
      .map((button) => button.textContent);
    expect(buttons).toEqual([
      t('ui.code.parts.permission.decision.allow_once'),
      t('ui.code.parts.permission.decision.allow_session', { rule: part.sessionRule }),
      t('ui.code.parts.permission.decision.deny'),
    ]);
    await userEvent.click(within(bar).getByRole('button', { name: t('ui.code.parts.permission.decision.deny') }));
    expect(onAct).toHaveBeenCalledWith({ kind: 'permission', requestId: part.id, decision: 'deny' });
  });

  it('counts the time up', () => {
    vi.useFakeTimers();
    const { agent } = fakeAgent({ messages: [reply([permission()])] });
    show(agent);
    act(() => {
      vi.advanceTimersByTime(65_000);
    });
    expect(screen.getByText(t('code.agent.waiting.elapsed', { time: '1m 05s' }))).toBeInTheDocument();
    vi.useRealTimers();
  });

  it('draws nothing when nothing waits (negative control), and nothing for an answered card', () => {
    const { agent } = fakeAgent({ messages: [reply([permission({ status: 'allowed', decision: 'allow_once' })])] });
    show(agent);
    expect(screen.queryByRole('region', { name: t('code.agent.waiting.region') })).toBeNull();
    expect(screen.queryByText(t('code.agent.waiting.reviewer'))).toBeNull();
  });

  it('says the reviewer is checking while a command waits for its verdict in Auto', () => {
    const command = {
      type: 'command',
      id: 'c-1',
      command: 'ls',
      cwd: '.',
      streamId: 'x',
      status: 'pending',
      exitCode: null,
      output: '',
      durationMs: null,
    };
    const { agent, set } = fakeAgent({ messages: [reply([command] as unknown as Message['parts'])] });
    show(agent);
    expect(screen.getByText(t('code.agent.waiting.reviewer'))).toBeInTheDocument();
    // The card arrives: the reviewer line gives way to the status line.
    act(() => {
      set({ messages: [reply([command, permission()] as unknown as Message['parts'])] });
    });
    expect(screen.queryByText(t('code.agent.waiting.reviewer'))).toBeNull();
    expect(screen.getByRole('region', { name: t('code.agent.waiting.region') })).toBeInTheDocument();
  });

  it('does not claim a reviewer wait outside Auto', () => {
    const command = {
      type: 'command',
      id: 'c-1',
      command: 'ls',
      cwd: '.',
      streamId: 'x',
      status: 'pending',
      exitCode: null,
      output: '',
      durationMs: null,
    };
    const { agent } = fakeAgent({
      session: session({ permissionMode: 'ask' }),
      messages: [reply([command] as unknown as Message['parts'])],
    });
    show(agent);
    expect(screen.queryByText(t('code.agent.waiting.reviewer'))).toBeNull();
  });
});

describe('the tab title', () => {
  it('carries "(!)" while a card waits, keeps it over a new title, and drops it once answered', async () => {
    const part = permission();
    const { agent, set } = fakeAgent({ messages: [reply([part])] });
    show(agent);
    expect(document.title).toBe('(!) Cuck Code');
    await act(async () => {
      document.title = 'Code · Cuck';
      await Promise.resolve();
    });
    expect(document.title).toBe('(!) Code · Cuck');
    act(() => {
      set({ messages: [reply([{ ...part, status: 'allowed', decision: 'allow_once' }])] });
    });
    expect(document.title).toBe('Code · Cuck');
  });

  it('is plain without a waiting card (negative control)', () => {
    const { agent } = fakeAgent({ messages: [] });
    show(agent);
    expect(document.title).toBe('Cuck Code');
  });

  it('marks and unmarks once', () => {
    expect(markTitle(markTitle('A'))).toBe('(!) A');
    expect(unmarkTitle('(!) A')).toBe('A');
    expect(unmarkTitle('A')).toBe('A');
  });
});

describe('the alert', () => {
  it('toasts and notifies when a card appears while the person is not looking', () => {
    vi.spyOn(document, 'hasFocus').mockReturnValue(false);
    const shown = vi.fn(() => true);
    const platform = createFakePlatform({
      notifications: { permission: () => 'granted', requestPermission: () => Promise.resolve('granted'), show: shown },
    });
    const part = permission();
    const { agent } = fakeAgent({ messages: [reply([part])] });
    show(agent, createTestServices({ platform }));
    expect(toast.show).toHaveBeenCalledOnce();
    expect(toast.show.mock.calls[0]?.[0]).toMatchObject({
      title: t('code.agent.waiting.toastTitle'),
      description: COMMAND,
    });
    expect(shown).toHaveBeenCalledWith(expect.objectContaining({ body: COMMAND }));
  });

  it('stays quiet when the person is looking (negative control), and never alerts twice for one card', () => {
    const { agent, set } = fakeAgent({ messages: [reply([permission()])] });
    show(agent);
    expect(toast.show).not.toHaveBeenCalled();
    vi.spyOn(document, 'hasFocus').mockReturnValue(false);
    const next = permission();
    act(() => {
      set({ messages: [reply([next])] });
    });
    expect(toast.show).toHaveBeenCalledOnce();
    act(() => {
      set({ busyIds: new Set(['x']) });
    });
    expect(toast.show).toHaveBeenCalledOnce();
  });
});

describe('the session list', () => {
  it('marks a session that needs you with its own words, not the running dot', async () => {
    const api = createFakeApi({
      listCodeSessions: () =>
        Promise.resolve({
          data: [
            session({ id: 's-1' }),
            session({ id: 's-2', title: 'Needs a click', status: 'waiting' }),
            session({ id: 's-3', title: 'Working', status: 'running' }),
          ],
        }),
    } as never);
    const { agent } = fakeAgent({});
    render(
      <TestProviders services={createTestServices({ api })}>
        <SessionPicker agent={agent} session={session({ id: 's-1' })} running={false} waiting={0} />
      </TestProviders>,
    );
    await screen.findByRole('combobox');
    await userEvent.click(screen.getByRole('combobox'));
    const options = await screen.findAllByRole('option', { hidden: true });
    const text = options.map((option) => option.textContent);
    expect(text.find((label) => label.includes('Needs a click'))).toContain(`(!) ${t('code.agent.sessions.needsYou')}`);
    expect(text.find((label) => label.includes('Working'))).toContain('●');
    expect(text.find((label) => label.includes('Working'))).not.toContain('(!)');
  });
});

describe('the hosted build', () => {
  it('draws the permission card and sends the alert through the bridge as a hub toast', () => {
    vi.stubGlobal('__HUB_BUILD__', true);
    vi.spyOn(document, 'hasFocus').mockReturnValue(false);
    const origin = 'https://hub.example';
    const posted: unknown[] = [];
    const env: HubBridgeEnvironment = {
      self: {
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
      },
      parent: { postMessage: (message: unknown) => posted.push(message) },
      origin,
      parentPage: () => `${origin}/plugins/cuck`,
      framePage: () => `${origin}/api/plugin-frames/cuck/app/chat`,
      timeoutMs: 50,
    };
    const platform = createFakePlatform(createHubPlatform(env));
    const part = permission();
    const { agent } = fakeAgent({ messages: [reply([part])] });
    render(
      <TestProviders services={createTestServices({ platform })}>
        <AgentPartView part={part} />
        <WaitingBar agent={agent} />
      </TestProviders>,
    );
    expect(
      screen.getByRole('group', {
        name: t('ui.code.parts.cardName', { kind: t('ui.code.parts.kind.permission_request'), subject: COMMAND }),
      }),
    ).toBeInTheDocument();
    expect(posted).toContainEqual(
      expect.objectContaining({ type: 'cuck-hub:toast', title: t('code.agent.waiting.toastTitle'), body: COMMAND }),
    );
  });
});

describe('helpers', () => {
  it('flattens and cuts a command, and formats the wait', () => {
    expect(oneLine('a\n  b\tc')).toBe('a b c');
    expect(oneLine('x'.repeat(200)).length).toBe(140);
    expect(elapsedText(5_000)).toBe('5s');
    expect(elapsedText(185_000)).toBe('3m 05s');
    expect(elapsedText(3_720_000)).toBe('1h 02m');
  });
});
