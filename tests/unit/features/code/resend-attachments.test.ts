/**
 * Edit and Resend of the person's words that carried files send the files again (one-chat, lane S 14a note: a
 * session's message takes `attachmentIds`; the turn reads them): the words go back to before them and are sent with
 * the same attachments, whether resent as they were or edited. The new words show their files at once (their
 * `attachment` parts). Words without files send none. Against fakes of the sessions api.
 * Negative control: before this, `resendFrom` sent the words alone (no `attachmentIds`).
 */
import { describe, expect, it, vi } from 'vitest';
import type {
  Attachment,
  CodeSession,
  CursorPage,
  Message,
  StreamLifecycleEvent,
  StreamOutcome,
} from '../../../../src/api/contract/index.ts';
import { createAgentController } from '../../../../src/features/code/state/agent.ts';
import { codeWorkspaceSwitches } from '../../../../src/app/code/switches.ts';
import type { CodeWorkspaceBackend } from '@cuckcode/ui/code';

const at = '2026-12-09T08:00:00.000Z';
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
const PICTURE: Attachment = {
  id: 'att-1',
  name: 'screen.png',
  mimeType: 'image/png',
  sizeBytes: 2048,
  url: null,
  createdAt: at,
};
const NOTES: Attachment = {
  id: 'att-2',
  name: 'notes.txt',
  mimeType: 'text/plain',
  sizeBytes: 120,
  url: null,
  createdAt: at,
};
const HISTORY = [
  {
    ...message('t1:in', 'user', 'fix it', 1),
    parts: [
      { type: 'text', text: 'fix it' },
      { type: 'attachment', attachment: PICTURE },
      { type: 'attachment', attachment: NOTES },
    ],
  } satisfies Message,
  message('t1', 'assistant', 'done', 2),
  message('t2:in', 'user', 'now the tests', 3),
  message('t2', 'assistant', 'tests pass', 4),
];

function setup() {
  const turns: {
    content: string;
    replyKey: string | undefined;
    cancel: ReturnType<typeof vi.fn>;
    request: unknown;
  }[] = [];
  const startTurn = vi.fn(
    (
      _id: string,
      request: { content: string; assistantClientMessageId?: string },
      _onEvent: (event: StreamLifecycleEvent) => void,
    ) => {
      let finish: (o: StreamOutcome) => void = () => undefined;
      const done = new Promise<StreamOutcome>((resolve) => (finish = resolve));
      const cancel = vi.fn(() => {
        finish({
          kind: 'error',
          error: { code: 'cancelled', message: 'x', requestId: 'r', retryable: false },
        } as never);
      });
      turns.push({ content: request.content, replyKey: request.assistantClientMessageId, cancel, request });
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
    rewindCodeSession: vi.fn(() =>
      Promise.resolve({ restored: [], deleted: [], droppedMessageIds: [], restore: 'conversation', continues: null }),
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
  return { agent, api, turns };
}

describe('resend and edit of words that carried files', () => {
  it('Resend sends the same files again with the words', async () => {
    const { agent, turns } = setup();
    await agent.start();
    expect(await agent.resendFrom('t1:in', 'fix it')).toBe(true);
    expect(turns[0]?.request).toMatchObject({ content: 'fix it', attachmentIds: ['att-1', 'att-2'] });
    // The words sent again show their files at once.
    const mine = agent.state().messages.findLast((m) => m.role === 'user');
    expect(mine?.parts?.flatMap((part) => (part.type === 'attachment' ? [part.attachment.id] : []))).toEqual([
      'att-1',
      'att-2',
    ]);
  });

  it('an edit keeps the files: the edited words go with them', async () => {
    const { agent, turns } = setup();
    await agent.start();
    expect(await agent.resendFrom('t1:in', 'fix it, and the header too')).toBe(true);
    expect(turns[0]?.request).toMatchObject({
      content: 'fix it, and the header too',
      attachmentIds: ['att-1', 'att-2'],
    });
  });

  it('words without files send none', async () => {
    const { agent, turns } = setup();
    await agent.start();
    expect(await agent.resendFrom('t2:in', 'now the tests')).toBe(true);
    expect(turns[0]?.request).not.toHaveProperty('attachmentIds');
  });
});
