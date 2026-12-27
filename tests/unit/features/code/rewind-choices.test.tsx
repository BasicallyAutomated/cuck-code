/**
 * Rewind asks how (2026-12-02, as Claude Code's `/rewind`): "Conversation only" chosen first, "Conversation and
 * files", "Files only", or Cancel; the two with the files are unavailable, saying why, when the turn took no
 * checkpoint. The controller sends the choice, takes the messages out only when the conversation goes back, and stops a
 * running reply first.
 */
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  CodeSession,
  CursorPage,
  Message,
  StreamLifecycleEvent,
  StreamOutcome,
} from '../../../../src/api/contract/index.ts';
import { t } from '../../../../src/copy/index.ts';
import { codeWorkspaceSwitches } from '../../../../src/app/code/switches.ts';
import { createAgentController } from '../../../../src/features/code/state/agent.ts';
import { RewindAction } from '../../../../src/app/chat-surface/actions/RewindAction.tsx';
import type { CodeWorkspaceBackend } from '@cuckcode/ui/code';

afterEach(() => {
  cleanup();
});

const radio = (key: 'chatSurface.rewind.conversation' | 'chatSurface.rewind.both' | 'chatSurface.rewind.files') =>
  screen.getByRole('radio', { name: new RegExp(String(t(key))) });

describe('the rewind dialog', () => {
  it('asks how, the conversation only first; without a checkpoint the files are unavailable, saying why', async () => {
    const user = userEvent.setup();
    const onRewind = vi.fn(() => Promise.resolve());
    render(<RewindAction onRewind={onRewind} checkpointed={false} running={false} />);
    await user.click(screen.getByRole('button', { name: String(t('chatSurface.rewind.action')) }));
    expect(radio('chatSurface.rewind.conversation')).toBeChecked();
    expect(radio('chatSurface.rewind.both')).toBeDisabled();
    expect(radio('chatSurface.rewind.files')).toBeDisabled();
    expect(screen.getAllByText(String(t('chatSurface.rewind.noCheckpoint')))).toHaveLength(2);
    expect(screen.queryByText(String(t('chatSurface.rewind.whileRunning')))).toBeNull();
    await user.click(screen.getByRole('button', { name: String(t('chatSurface.rewind.confirm')) }));
    expect(onRewind).toHaveBeenCalledWith('conversation');
  });

  it('with a checkpoint offers the files too, and says a running reply stops first', async () => {
    const user = userEvent.setup();
    const onRewind = vi.fn(() => Promise.resolve());
    render(<RewindAction onRewind={onRewind} checkpointed running />);
    await user.click(screen.getByRole('button', { name: String(t('chatSurface.rewind.action')) }));
    expect(screen.getByText(String(t('chatSurface.rewind.whileRunning')))).toBeInTheDocument();
    await user.click(radio('chatSurface.rewind.files'));
    await user.click(screen.getByRole('button', { name: String(t('chatSurface.rewind.confirm')) }));
    expect(onRewind).toHaveBeenCalledWith('files');
  });

  it('Cancel rewinds nothing', async () => {
    const user = userEvent.setup();
    const onRewind = vi.fn(() => Promise.resolve());
    render(<RewindAction onRewind={onRewind} checkpointed running={false} />);
    await user.click(screen.getByRole('button', { name: String(t('chatSurface.rewind.action')) }));
    await user.click(screen.getByRole('button', { name: /cancel/i }));
    expect(onRewind).not.toHaveBeenCalled();
  });
});

const at = '2026-12-02T08:00:00.000Z';
const SESSION = {
  id: 's1',
  projectId: 'p1',
  title: 'Session',
  permissionMode: 'ask',
  toolHost: 'server',
  toolsets: [],
  status: 'open',
  rules: { edits: false, commands: [], tools: [] },
  messageCount: 4,
  createdAt: at,
  updatedAt: at,
} as unknown as CodeSession;
const message = (id: string, role: 'user' | 'assistant', content: string, position: number): Message => ({
  id,
  clientMessageId: id,
  conversationId: 's1',
  role,
  content,
  status: 'complete',
  position,
  createdAt: at,
});
const HISTORY = [
  message('t1:in', 'user', 'one', 1),
  message('t1', 'assistant', 'done one', 2),
  message('t2:in', 'user', 'two', 3),
  message('t2', 'assistant', 'done two', 4),
];

function setup() {
  const cancels: ReturnType<typeof vi.fn>[] = [];
  const startTurn = vi.fn(
    (_id: string, _request: { content: string }, _onEvent: (event: StreamLifecycleEvent) => void) => {
      let finish: (o: StreamOutcome) => void = () => undefined;
      const done = new Promise<StreamOutcome>((resolve) => (finish = resolve));
      const cancel = vi.fn(() => {
        finish({
          kind: 'error',
          error: { code: 'cancelled', message: 'x', requestId: 'r', retryable: false },
        } as never);
      });
      cancels.push(cancel);
      return { docId: 'd', done, cancel };
    },
  );
  const page = (data: readonly unknown[]) =>
    ({ data, prevCursor: null, nextCursor: null }) as unknown as CursorPage<never>;
  const api = {
    listCodeSessions: vi.fn(() => Promise.resolve(page([SESSION]))),
    startCodeSession: vi.fn(),
    getCodeSession: vi.fn(() => Promise.resolve(SESSION)),
    listCodeSessionMessages: vi.fn(() => Promise.resolve(page(HISTORY))),
    updateCodeSession: vi.fn(),
    actOnCodePart: vi.fn(),
    rewindCodeSession: vi.fn((_s: string, _m: string, body?: { restore?: string }) =>
      Promise.resolve({
        restored: [],
        deleted: [],
        droppedMessageIds: body?.restore === 'files' ? [] : ['t2:in', 't2'],
        restore: body?.restore ?? 'conversation',
        continues: body?.restore === 'files' ? null : 'exact',
      }),
    ),
    forkCodeSession: vi.fn(),
    sendCodeMessage: vi.fn(),
  };
  const backend = {
    kind: 'server',
    projectId: 'p1',
    toolHost: 'server',
    startTurn,
    commandOutput: () => null,
    hostPermissions: null,
    restoreCheckpoint: null,
  } as unknown as CodeWorkspaceBackend;
  const agent = createAgentController({
    api: api as never,
    backend,
    markdown: { openStream: vi.fn(), closeStream: vi.fn(), renderMessages: vi.fn(() => Promise.resolve()) },
    switches: codeWorkspaceSwitches('web'),
    permissionMode: 'ask',
  });
  return { agent, api, cancels };
}

describe('the controller’s rewind', () => {
  it('sends the choice and takes the turn and every later message out', async () => {
    const { agent, api } = setup();
    await agent.start();
    await agent.rewind('t2', 'conversation');
    expect(api.rewindCodeSession).toHaveBeenCalledWith('s1', 't2', { restore: 'conversation' });
    expect(agent.state().messages.map((m) => m.id)).toEqual(['t1:in', 't1']);
  });

  it('files only leaves the conversation as it is', async () => {
    const { agent, api } = setup();
    await agent.start();
    await agent.rewind('t2', 'files');
    expect(api.rewindCodeSession).toHaveBeenCalledWith('s1', 't2', { restore: 'files' });
    expect(agent.state().messages).toHaveLength(4);
  });

  it('stops a running reply, then rewinds, as one action', async () => {
    const { agent, api, cancels } = setup();
    await agent.start();
    void agent.send('three');
    expect(agent.state().running).toBe(true);
    await agent.rewind('t2', 'conversation');
    expect(cancels[0]).toHaveBeenCalledTimes(1);
    expect(api.rewindCodeSession).toHaveBeenCalledWith('s1', 't2', { restore: 'conversation' });
    expect(agent.state().running).toBe(false);
    expect(agent.state().messages.map((m) => m.id)).toEqual(['t1:in', 't1']);
  });
});
