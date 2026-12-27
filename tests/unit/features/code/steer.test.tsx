/**
 * Mid-turn messages and settings in the Code tab (2026-11-29): while a reply runs the composer still sends
 * (`AgentComposer`'s `steer`), the message waits above the composer and
 * moves into the reply once it lands; one the reply missed is followed as the next reply, one
 * the person stopped the reply before goes back to the composer; a model or effort changed meanwhile says it applies
 * after this reply. Negative control: with the change stashed the second send is dropped (no `steerCodeMessage`).
 */
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AgentPartView, AgentPartsProvider } from '@cuckcode/ui';
import type {
  CodeSession,
  CursorPage,
  SteerPart,
  StreamLifecycleEvent,
  StreamOutcome,
} from '../../../../src/api/contract/index.ts';
import { t } from '../../../../src/copy/index.ts';
import { codeWorkspaceSwitches } from '../../../../src/app/code/switches.ts';
import { createAgentController } from '../../../../src/features/code/state/agent.ts';
import { QueuedSteers } from '../../../../src/features/code/views/steer/SteerMessage.tsx';
import { steerRenderers } from '../../../../src/features/code/views/steer/steer-renderer.ts';
import { agentNoticeText } from '../../../../src/features/code/views/agent-notice.ts';
import type { CodeWorkspaceBackend } from '@cuckcode/ui/code';
import { TestProviders, createTestServices } from '../../shell/harness.tsx';

afterEach(cleanup);

const SESSION: CodeSession = {
  id: 's1',
  projectId: 'p1',
  title: 'Session',
  permissionMode: 'ask',
  toolHost: 'server',
  toolsets: ['files', 'commands', 'git', 'tests'],
  status: 'idle',
  rules: { edits: false, commands: [], tools: [] },
  messageCount: 0,
  createdAt: '2026-11-29T08:00:00.000Z',
  updatedAt: '2026-11-29T08:00:00.000Z',
  modelId: null,
  effort: null,
};

const steerPart = (patch: Partial<SteerPart>): SteerPart => ({
  type: 'steer',
  id: 'x',
  text: 'Also say BANANA',
  status: 'delivered',
  sentAt: '2026-11-29T08:00:01.000Z',
  afterStep: 2,
  nextReplyId: null,
  ...patch,
});

function setup() {
  const turns: {
    readonly request: { readonly assistantClientMessageId: string; readonly content: string };
    readonly onEvent: (event: StreamLifecycleEvent) => void;
    readonly finish: (outcome: StreamOutcome) => void;
  }[] = [];
  const startTurn = vi.fn(
    (
      _sessionId: string,
      request: { readonly assistantClientMessageId: string; readonly content: string },
      onEvent: (event: StreamLifecycleEvent) => void,
    ) => {
      let finish: (outcome: StreamOutcome) => void = () => undefined;
      const done = new Promise<StreamOutcome>((resolve) => (finish = resolve));
      turns.push({ request, onEvent, finish });
      return { docId: request.assistantClientMessageId, done, cancel: vi.fn(), detach: () => undefined };
    },
  );
  const page = (data: readonly unknown[]): CursorPage<never> =>
    ({ data, prevCursor: null, nextCursor: null }) as unknown as CursorPage<never>;
  const api = {
    listCodeSessions: vi.fn(() => Promise.resolve(page([SESSION]))),
    startCodeSession: vi.fn(),
    getCodeSession: vi.fn(),
    listCodeSessionMessages: vi.fn(() => Promise.resolve(page([]))),
    updateCodeSession: vi.fn(() => Promise.resolve(SESSION)),
    actOnCodePart: vi.fn(),
    rewindCodeSession: vi.fn(),
    forkCodeSession: vi.fn(),
    sendCodeMessage: vi.fn(),
    steerCodeMessage: vi.fn(() => Promise.resolve({ status: 'queued' as const, replyId: 'r1' })),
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
    api,
    backend,
    markdown: { openStream: vi.fn(), closeStream: vi.fn(), renderMessages: vi.fn(() => Promise.resolve()) },
    switches: codeWorkspaceSwitches('web'),
    permissionMode: 'ask',
  });
  /** Ends turn `n` (its reply as it stands). */
  const end = async (n: number): Promise<void> => {
    const turn = turns[n];
    const reply = agent.state().messages.find((message) => message.role === 'assistant');
    turn?.finish({ kind: 'completed', message: { ...(reply ?? { id: 'r', parts: [] }), status: 'complete' } as never });
    await new Promise((resolve) => setTimeout(resolve, 0));
  };
  return { agent, api, startTurn, turns, end };
}

/** Starts a running turn whose reply exists (the server's `message.created`). */
async function running(context: ReturnType<typeof setup>) {
  await context.agent.start();
  void context.agent.send('fix it');
  await new Promise((resolve) => setTimeout(resolve, 0));
  const turn = context.turns[0];
  turn?.onEvent({
    type: 'message.created',
    message: {
      id: turn.request.assistantClientMessageId,
      conversationId: 's1',
      role: 'assistant',
      content: '',
      status: 'streaming',
      position: 2,
      createdAt: '2026-11-29T08:00:00.000Z',
      parts: [],
    },
  });
  return turn;
}

describe('a message sent while the reply runs', () => {
  it('is sent as a steer, waits, then shows in the reply where it landed', async () => {
    const context = setup();
    const turn = await running(context);
    expect(context.agent.state().running).toBe(true);
    await context.agent.send('Also say BANANA');
    // Not a second turn: a steer of the running one.
    expect(context.startTurn).toHaveBeenCalledTimes(1);
    expect(context.api.steerCodeMessage).toHaveBeenCalledWith(
      's1',
      expect.objectContaining({ content: 'Also say BANANA' }),
    );
    const [queued] = context.agent.state().steers;
    expect(queued).toMatchObject({ text: 'Also say BANANA', status: 'queued' });
    turn?.onEvent({
      type: 'message.part',
      messageId: turn.request.assistantClientMessageId,
      index: 0,
      part: steerPart({ id: queued?.id ?? '' }),
    });
    expect(context.agent.state().steers).toEqual([]);
    const reply = context.agent.state().messages.find((message) => message.role === 'assistant');
    expect(reply?.parts?.[0]).toMatchObject({ type: 'steer', status: 'delivered' });
    await context.end(0);
    expect(context.startTurn).toHaveBeenCalledTimes(1);
  });

  it('one the reply missed is followed as the next reply, with its words as the message', async () => {
    const context = setup();
    const turn = await running(context);
    await context.agent.send('Also say BANANA');
    const [queued] = context.agent.state().steers;
    turn?.onEvent({
      type: 'message.part',
      messageId: turn.request.assistantClientMessageId,
      index: 0,
      part: steerPart({ id: queued?.id ?? '', status: 'carried', afterStep: null, nextReplyId: queued?.replyId ?? '' }),
    });
    await context.end(0);
    expect(context.startTurn).toHaveBeenCalledTimes(2);
    expect(context.turns[1]?.request).toMatchObject({
      assistantClientMessageId: queued?.replyId,
      content: 'Also say BANANA',
    });
    expect(context.agent.state().running).toBe(true);
    expect(
      context.agent
        .state()
        .messages.filter((message) => message.role === 'user')
        .at(-1)?.content,
    ).toBe('Also say BANANA');
  });

  it('one the person stopped the reply before goes back to the composer', async () => {
    const context = setup();
    const turn = await running(context);
    await context.agent.send('Also say BANANA');
    const [queued] = context.agent.state().steers;
    turn?.onEvent({
      type: 'message.part',
      messageId: turn.request.assistantClientMessageId,
      index: 0,
      part: steerPart({ id: queued?.id ?? '', status: 'returned', afterStep: null }),
    });
    expect(context.agent.state().steers).toEqual([]);
    expect(context.agent.state().prefill).toBe('Also say BANANA');
  });

  it('a model changed while it runs says it applies after this reply, until the reply ends', async () => {
    const context = setup();
    await running(context);
    context.agent.setChoice({ modelId: 'openai/next' });
    const notice = context.agent.state().notice;
    expect(notice).toEqual({ kind: 'afterTurn' });
    expect(agentNoticeText({ kind: 'afterTurn' })).toBe(t('code.agent.afterTurn'));
    await context.end(0);
    expect(context.agent.state().notice).toBeNull();
  });
});

describe('how a steer looks', () => {
  it('waits above the composer, then reads as sent in the reply; a carried one draws nothing there', () => {
    const services = createTestServices();
    render(
      <TestProviders services={services}>
        <QueuedSteers
          steers={[
            { id: 'q', text: 'Also say BANANA', replyId: 'n', sentAt: '2026-11-29T08:00:00.000Z', status: 'queued' },
          ]}
        />
        <AgentPartsProvider value={{ renderers: steerRenderers() }}>
          <AgentPartView part={steerPart({ id: 'd', text: 'landed words' })} />
          <AgentPartView part={steerPart({ id: 'c', text: 'carried words', status: 'carried', nextReplyId: 'n' })} />
        </AgentPartsProvider>
      </TestProviders>,
    );
    expect(screen.getByRole('region', { name: t('code.agent.steer.waiting') })).toHaveTextContent('Also say BANANA');
    expect(screen.getByText(t('code.agent.steer.queued'))).toBeInTheDocument();
    expect(screen.getByText('landed words')).toBeInTheDocument();
    expect(screen.getByText(t('code.agent.steer.delivered'))).toBeInTheDocument();
    expect(screen.queryByText('carried words')).toBeNull();
  });
});
