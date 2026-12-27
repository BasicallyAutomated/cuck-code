/**
 * The shared message actions read only start-up words (one-chat step 2): the Chat tab, the default tab, draws them
 * before the Code tab's catalog ever loads, and a key read too early is a console error in dev and e2e (the e2e
 * console guard fails on it) and the raw key in production. Every key the actions, the resend questions and the
 * rewind read must be in the start-up catalog (src/copy/en/core.ts).
 */
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Message } from '../../../src/api/contract/index.ts';
import { enCore } from '../../../src/copy/en/core.ts';
import {
  ALL_MESSAGE_ACTIONS,
  ChatMessageActions,
  type MessageControls,
} from '../../../src/app/chat-surface/actions/index.ts';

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

const message = (role: Message['role'], id: string): Message => ({
  id,
  conversationId: 'c1',
  role,
  content: role === 'user' ? 'Hello there' : 'Hi.',
  status: 'complete',
  position: role === 'user' ? 0 : 1,
  createdAt: '2026-12-09T10:00:00.000Z',
});

const controls: MessageControls = {
  edit: () => undefined,
  resend: () => Promise.resolve(true),
  filesAt: () => ({ changed: false, checkpointed: false }),
  regenerate: () => undefined,
  fork: () => undefined,
  rewind: () => Promise.resolve(),
  checkpointed: () => false,
};

describe('the shared message actions', () => {
  it('read only words the app starts with', () => {
    read.clear();
    for (const [at, role] of (['user', 'assistant'] as const).entries()) {
      render(
        <ChatMessageActions
          message={message(role, `m${String(at)}`)}
          latest
          running={false}
          canFork
          controls={controls}
          caps={ALL_MESSAGE_ACTIONS}
        />,
      );
    }
    expect(read.size).toBeGreaterThan(0);
    const late = [...read].filter((key) => typeof lookupIn(enCore, key) !== 'string');
    expect(late).toEqual([]);
  });
});
