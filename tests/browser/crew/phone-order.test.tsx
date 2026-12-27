/**
 * A running reply on a portrait phone (390 × 844), in a real browser: its reasoning, its words, its steps, its tool
 * calls and its cards one after another in the order they came (2026-11-30, the owner), each row
 * of the chat kit's one model of a reply (packages/chat-ui/src/reply/flow.ts) drawn by the kit's own timeline. While
 * the reply grows the newest entry stays in view.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { page } from 'vitest/browser';
import { cleanup, render } from 'vitest-browser-react';
import { ProgressTimeline, timelineOf } from '@cuckcode/chat-ui';
import type { Message } from '@cuckcode/chat-ui/types';

const at = '2026-11-30T12:00:00.000Z';

type Part = NonNullable<Message['parts']>[number];

const PARTS: readonly Part[] = [
  { type: 'thinking', text: 'Look at the failing test before touching the parser.', durationMs: 2_400 },
  { type: 'text', text: 'First, the tests as they are.' },
  {
    type: 'command',
    id: 'cmd',
    command: 'pnpm test parser',
    cwd: '.',
    streamId: 's',
    status: 'failed',
    exitCode: 1,
    output: '1 failed',
    durationMs: 3_100,
  },
  { type: 'thinking', text: 'An off-by-one in the token end. Read the tokenizer.', durationMs: 1_200 },
  { type: 'tool_call', id: 'tu', name: 'Read', input: '{"file_path":"src/tokens.ts"}' },
  { type: 'tool_result', toolCallId: 'tu', output: 'export const end = …', isError: false },
  { type: 'text', text: 'The token end is one short. I will fix it and run them again.' },
  {
    type: 'permission_request',
    id: 'perm',
    action: 'execute',
    tool: 'cmd.run',
    target: 'pnpm test',
    cwd: null,
    sessionRule: 'pnpm test',
    options: ['allow_once', 'deny'],
    status: 'pending',
    decision: null,
  },
  { type: 'text', text: 'Waiting for you to allow the' },
  { type: 'thinking', text: 'If they allow it, run the whole suite' },
];

const asked: Message = {
  id: 'u',
  conversationId: 'c',
  role: 'user',
  content: 'Fix the failing parser test',
  status: 'complete',
  position: 1,
  createdAt: at,
};

const reply = (count: number): Message => ({
  id: 'r',
  clientMessageId: 'r',
  conversationId: 'c',
  role: 'assistant',
  content: '',
  status: 'streaming',
  position: 2,
  createdAt: at,
  parts: PARTS.slice(0, count),
});

function Phone({ count }: { readonly count: number }) {
  return (
    <div style={{ blockSize: '100dvh', display: 'flex', flexDirection: 'column' }}>
      <ProgressTimeline entries={timelineOf([asked, reply(count)])} onAction={() => undefined} />
    </div>
  );
}

/** The entries top to bottom, by kind, as the screen has them (each below the one before). */
function onScreen(): string[] {
  const items = [...document.querySelectorAll<HTMLElement>('[data-ui="phone-timeline"] li[data-kind]')];
  const tops = items.map((item) => item.getBoundingClientRect().top);
  expect(tops).toEqual([...tops].sort((a, b) => a - b));
  return items.map((item) => item.dataset['kind'] ?? '');
}

afterEach(async () => {
  await cleanup();
});

describe('a running reply on a portrait phone', () => {
  it('draws its reasoning, words, steps, calls and cards in the order they came, the newest in view', async () => {
    await page.viewport(390, 844);
    const screen = await render(<Phone count={4} />);
    await expect.poll(onScreen).toEqual(['asked', 'thinking', 'said', 'step', 'thinking']);

    await screen.rerender(<Phone count={PARTS.length} />);
    await expect
      .poll(onScreen)
      .toEqual(['asked', 'thinking', 'said', 'step', 'thinking', 'tool', 'said', 'approval', 'said', 'thinking']);
    // The newest reasoning is still growing ("Thinking…"), the earlier ones are over; the newest entry is in view.
    const thinking = [...document.querySelectorAll('li[data-kind="thinking"] [data-ui="thinking-block"]')];
    expect(thinking.map((block) => block.getAttribute('data-status'))).toEqual(['complete', 'complete', 'streaming']);
    const scroller = document.querySelector<HTMLElement>('[data-ui="phone-timeline"] [role="region"]');
    const last = document.querySelector<HTMLElement>('[data-ui="phone-timeline"] li:last-child');
    await expect
      .poll(
        () => (last?.getBoundingClientRect().bottom ?? Infinity) <= (scroller?.getBoundingClientRect().bottom ?? 0) + 1,
      )
      .toBe(true);
  });
});
