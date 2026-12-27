/**
 * The composer's `/model` and `/effort` (2026-11-28: a Claude Code session's slash commands map onto the
 * pickers) set the session's pick through the same update the pickers use, and are never sent as a message; and a
 * question card's answer goes out as the person's reply (the `answer` action had no endpoint and was refused).
 * Negative controls: a message that only starts like a command is sent as usual.
 */
import { describe, expect, it, vi } from 'vitest';
import { answersMessage, type CodeSession, type CursorPage, type Message } from '../../../../src/api/contract/index.ts';
import { codeWorkspaceSwitches } from '../../../../src/app/code/switches.ts';
import { createAgentController, replyItems, sessionCommandOf } from '../../../../src/features/code/state/agent.ts';
import type { CodeWorkspaceBackend } from '@cuckcode/ui/code';

const session: CodeSession = {
  id: 's1',
  projectId: 'p1',
  title: 't',
  permissionMode: 'ask',
  toolHost: 'server',
  toolsets: ['files', 'commands', 'git', 'tests'],
  status: 'idle',
  rules: { edits: false, commands: [], tools: [] },
  messageCount: 0,
  createdAt: '2026-11-28T06:00:00.000Z',
  updatedAt: '2026-11-28T06:00:00.000Z',
};

const asked: Message = {
  id: 'r1',
  clientMessageId: 'r1',
  replyId: 'r1',
  conversationId: 's1',
  role: 'assistant',
  content: 'Which minimap?',
  status: 'complete',
  position: 2,
  createdAt: '2026-11-28T06:00:00.000Z',
  parts: [
    {
      type: 'question',
      id: 'q1',
      question: 'Which minimap?',
      options: [
        { id: 'o1', label: 'Canvas 2D', description: null, recommended: true },
        { id: 'o2', label: 'three.js overlay', description: null, recommended: false },
      ],
      multiple: false,
      allowText: true,
      askedBy: null,
      status: 'pending',
      answer: null,
    },
  ],
};

function setup(history: readonly Message[] = []) {
  const page = (data: readonly unknown[]): CursorPage<never> =>
    ({ data, prevCursor: null, nextCursor: null }) as unknown as CursorPage<never>;
  const turn = () => ({ docId: 'r', done: new Promise(() => undefined), cancel: vi.fn(), detach: vi.fn() });
  const api = {
    listCodeSessions: vi.fn(() => Promise.resolve(page([session]))),
    startCodeSession: vi.fn(),
    getCodeSession: vi.fn(),
    listCodeSessionMessages: vi.fn(() => Promise.resolve(page(history))),
    updateCodeSession: vi.fn((_id: string, patch: object) => Promise.resolve({ ...session, ...patch })),
    actOnCodePart: vi.fn(),
    rewindCodeSession: vi.fn(),
    forkCodeSession: vi.fn(),
    sendCodeMessage: vi.fn(turn),
  };
  const backend = {
    kind: 'server',
    projectId: 'p1',
    toolHost: 'server',
    startTurn: vi.fn(turn),
    commandOutput: () => null,
    hostPermissions: null,
    restoreCheckpoint: null,
  } as unknown as CodeWorkspaceBackend & { startTurn: ReturnType<typeof vi.fn> };
  const agent = createAgentController({
    api: api as unknown as Parameters<typeof createAgentController>[0]['api'],
    backend,
    markdown: { openStream: vi.fn(), closeStream: vi.fn(), renderMessages: vi.fn(() => Promise.resolve()) },
    switches: codeWorkspaceSwitches('web'),
    permissionMode: 'ask',
  });
  const sent = () =>
    agent
      .state()
      .messages.filter((message) => message.role === 'user')
      .map((m) => m.content);
  return { agent, api, sent };
}

describe('reading a composer command', () => {
  it('knows /model and /effort, their defaults and their usage; anything else is not a command', () => {
    expect(sessionCommandOf('/model opus')).toEqual({ kind: 'model', value: 'opus' });
    expect(sessionCommandOf('/model Sonnet')).toEqual({ kind: 'model', value: 'sonnet' });
    expect(sessionCommandOf('/model openai/qwen3.8-27b')).toEqual({ kind: 'model', value: 'openai/qwen3.8-27b' });
    expect(sessionCommandOf('  /effort MAX ')).toEqual({ kind: 'effort', value: 'max' });
    expect(sessionCommandOf('/effort default')).toEqual({ kind: 'effort', value: null });
    expect(sessionCommandOf('/model default')).toEqual({ kind: 'model', value: null });
    expect(sessionCommandOf('/effort extreme')).toEqual({ kind: 'usage' });
    expect(sessionCommandOf('/model')).toEqual({ kind: 'usage' });
    expect(sessionCommandOf('/models are fun')).toBeNull();
    expect(sessionCommandOf('please /effort high')).toBeNull();
  });
});

describe('the composer’s commands set the session’s pick', () => {
  it('/effort high and /model opus update the session and send nothing', async () => {
    const { agent, api, sent } = setup();
    await agent.start();
    await agent.send('/effort high');
    expect(api.updateCodeSession).toHaveBeenLastCalledWith('s1', { effort: 'high' });
    expect(agent.state().notice).toEqual({ kind: 'effortSet', effort: 'high' });
    await agent.send('/model opus');
    expect(api.updateCodeSession).toHaveBeenLastCalledWith('s1', { modelId: 'opus' });
    expect(agent.state().notice).toEqual({ kind: 'modelSet', model: 'opus' });
    expect(sent()).toEqual([]);
    agent.dispose();
  });

  it('a bare /model shows how to use it; a message that only starts like one is sent (control)', async () => {
    const { agent, api, sent } = setup();
    await agent.start();
    await agent.send('/model');
    expect(agent.state().notice).toEqual({ kind: 'commandUsage' });
    expect(api.updateCodeSession).not.toHaveBeenCalled();
    // A real message waits for its turn to end (the stand-in's never does): it is in the transcript at once.
    void agent.send('/models: which one is cheaper?');
    expect(sent()).toEqual(['/models: which one is cheaper?']);
    agent.dispose();
  });
});

describe('a question card’s answer', () => {
  it('goes out as the person’s reply, in words', async () => {
    const { agent, sent } = setup([asked]);
    await agent.start();
    void agent.act({ kind: 'answer', questionId: 'q1', optionIds: ['o2'] });
    expect(sent()).toEqual(['three.js overlay']);
    agent.dispose();
  });

  it('an answer in their own words is sent as typed', async () => {
    const { agent, sent } = setup([asked]);
    await agent.start();
    void agent.act({ kind: 'answer', questionId: 'q1', optionIds: [], text: 'An SVG layer' });
    expect(sent()).toEqual(['An SVG layer']);
    agent.dispose();
  });
});

describe('questions asked together (2026-11-28: two cards, each with its own Send)', () => {
  const card = (id: string, question: string, labels: readonly string[]) => ({
    type: 'question' as const,
    id,
    question,
    options: labels.map((label, index) => ({
      id: `${id}o${String(index + 1)}`,
      label,
      description: null,
      recommended: false,
    })),
    multiple: false,
    allowText: true,
    askedBy: null,
    status: 'pending' as const,
    answer: null,
  });
  const two: Message = {
    ...asked,
    content: 'Two questions',
    parts: [
      card('q1', 'Which minimap?', ['Canvas 2D', 'three.js overlay']),
      card('q2', 'Which branch?', ['main', 'a new one']),
    ],
  };
  const cards = (agent: ReturnType<typeof setup>['agent']) =>
    agent
      .state()
      .messages.flatMap((message) => message.parts ?? [])
      .filter((part) => part.type === 'question');

  it('the first answer is saved, not sent; the last sends both in one message', async () => {
    const { agent, sent } = setup([two]);
    await agent.start();
    expect(cards(agent).map((part) => part.group)).toEqual([
      { index: 0, count: 2, unanswered: 1 },
      { index: 1, count: 2, unanswered: 1 },
    ]);
    await agent.act({ kind: 'answer', questionId: 'q1', optionIds: ['q1o2'] });
    // Before this, that one Send started the next turn with this answer alone.
    expect(sent()).toEqual([]);
    expect(cards(agent).map((part) => [part.draft, part.group?.unanswered])).toEqual([
      [{ optionIds: ['q1o2'], text: null }, 1],
      [undefined, 0],
    ]);
    void agent.act({ kind: 'answer', questionId: 'q2', optionIds: [], text: 'cc/minimap' });
    expect(sent()).toEqual([
      answersMessage([
        { question: 'Which minimap?', words: 'three.js overlay' },
        { question: 'Which branch?', words: 'cc/minimap' },
      ]),
    ]);
    // Both read answered at once, so neither can be sent again.
    expect(cards(agent).map((part) => part.status)).toEqual(['answered', 'answered']);
    agent.dispose();
  });

  it('a single open card still sends at once (control)', async () => {
    const one: Message = {
      ...two,
      parts: [
        card('q1', 'Which minimap?', ['Canvas 2D', 'three.js overlay']),
        { ...card('q2', 'Which branch?', ['main']), status: 'answered', answer: { optionIds: ['q2o1'], text: null } },
      ],
    };
    const { agent, sent } = setup([one]);
    await agent.start();
    void agent.act({ kind: 'answer', questionId: 'q1', optionIds: ['q1o1'] });
    expect(sent()).toEqual(['Canvas 2D']);
    agent.dispose();
  });
});

describe('an open question is drawn last in its reply', () => {
  it('after the reply’s tool calls, however early it was filed (2026-11-28: parts 1 and 2 of 489)', () => {
    const question = asked.parts?.[0];
    if (question?.type !== 'question') throw new Error('fixture');
    const parts: NonNullable<Message['parts']> = [
      question,
      { type: 'tool_call', id: 'c1', name: 'Bash', input: '{"command":"ls"}' },
      { type: 'tool_result', toolCallId: 'c1', output: 'a', isError: false },
    ];
    const reply: Message = { ...asked, parts };
    expect(replyItems(reply).map((item) => item.kind)).toEqual(['tool', 'agent']);
    // Answered, it stays where it was asked (control).
    const answered: Message = {
      ...reply,
      parts: [
        { ...question, status: 'answered', answer: { optionIds: ['o1'], text: null } },
        ...(reply.parts ?? []).slice(1),
      ],
    };
    expect(replyItems(answered).map((item) => item.kind)).toEqual(['agent', 'tool']);
  });
});
