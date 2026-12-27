/**
 * The shared chat row reads only start-up words (one-chat step 15c prerequisite): ChatMessage and its turn-error note
 * go into the Chat tab, the default tab, which draws them before the Code tab's catalog ever loads. Every key a row
 * reads (the person, the agent, the supervisor's note, the app's loop note, the tests followed, a restart's stop, a
 * failed turn and its Retry) must be in the start-up catalog (src/copy/en/core.ts).
 * Negative control: before the keys moved to `chatSurface.*`, eight `code.agent.*` keys were read here.
 */
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Message, MessagePart } from '../../../src/api/contract/index.ts';
import { enCore } from '../../../src/copy/en/core.ts';
import { ALL_MESSAGE_ACTIONS, type MessageControls } from '../../../src/app/chat-surface/actions/index.ts';
import { ChatMessage, TurnErrorNote, type ReplyBody } from '../../../src/app/chat-surface/ChatMessage.tsx';

const read = vi.hoisted(() => new Set<string>());
vi.mock('../../../src/copy/index.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../src/copy/index.ts')>();
  const recording = ((key: string, ...args: never[]) => {
    read.add(key);
    return (actual.t as (key: string, ...rest: never[]) => ReturnType<typeof actual.t>)(key, ...args);
  }) as typeof actual.t;
  return { ...actual, t: recording, useCopy: () => recording };
});

afterEach(() => {
  cleanup();
});

function lookupIn(catalog: unknown, key: string): unknown {
  let node: unknown = catalog;
  for (const part of key.split('.')) {
    if (typeof node !== 'object' || node === null) return undefined;
    node = (node as Record<string, unknown>)[part];
  }
  return node;
}

const message = (over: Partial<Message> & Pick<Message, 'id' | 'role'>): Message => ({
  conversationId: 'c1',
  content: 'Hello there',
  status: 'complete',
  position: 0,
  createdAt: '2026-12-09T10:00:00.000Z',
  ...over,
});

const declared = { paths: ['tests/total.test.ts'], was: 'total(2.5) is 2', now: 'total(2.5) is 3' };
const followedParts: MessagePart[] = [
  { type: 'tool_call', id: 'a', name: 'declare_test_update', input: JSON.stringify(declared) },
  { type: 'tool_result', toolCallId: 'a', output: JSON.stringify(declared), isError: false },
];

const controls: MessageControls = {
  edit: () => undefined,
  resend: () => Promise.resolve(true),
  filesAt: () => ({ changed: false, checkpointed: false }),
  regenerate: () => undefined,
  fork: () => undefined,
  rewind: () => Promise.resolve(),
  checkpointed: () => false,
};

const Reply: ReplyBody = ({ message: reply }) => <p>{reply.content}</p>;
const rows = { headingLevel: 3, density: 'comfortable', showTimestamps: false, quietBar: true } as const;

const row = (msg: Message) => (
  <ChatMessage
    key={msg.id}
    message={msg}
    latest
    running={false}
    canFork={false}
    controls={controls}
    caps={ALL_MESSAGE_ACTIONS}
    sessionId={null}
    wasRunning={false}
    rows={rows}
    Reply={Reply}
    onRetry={() => undefined}
  />
);

describe('the shared chat row', () => {
  it('reads only words the app starts with', () => {
    read.clear();
    render(
      <>
        {row(message({ id: 'u1', role: 'user' }))}
        {row(message({ id: 'n1', role: 'user', author: { kind: 'system', id: 'supervisor' } }))}
        {row(
          message({
            id: 'r1',
            role: 'assistant',
            status: 'error',
            error: { code: 'timeout', message: 'boom', retryable: false, requestId: 'q1' },
            notes: ['It repeated the same call: stopped it.'],
            parts: followedParts,
          }),
        )}
        {row(
          message({
            id: 'r2',
            role: 'assistant',
            status: 'stopped',
            error: { code: 'stream_interrupted', message: 'restart', retryable: false, requestId: 'q1' },
          }),
        )}
        <TurnErrorNote
          error={{ code: 'timeout', message: 'boom', retryable: false, requestId: 'q1' }}
          running={false}
          onRetry={() => undefined}
        />
      </>,
    );
    expect(read.size).toBeGreaterThan(0);
    const late = [...read].filter((key) => typeof lookupIn(enCore, key) !== 'string');
    expect(late).toEqual([]);
  });
});
