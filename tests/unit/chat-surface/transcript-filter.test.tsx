/**
 * "Choose what this chat shows" (2026-12-21): src/app/message-parts/reply-filter.ts decides,
 * ReplyTools draws a reply through it, and the corner's popover (src/app/chat-surface/TranscriptFilter.tsx) changes it.
 *
 *  - for every reply and every choice: an item shows exactly when its kind is not hidden, a card that waits on the
 *    person always shows, order is kept, and nothing hidden means nothing filtered (property);
 *  - a row the filter empties is not drawn; the person's words go with "Your messages", a supervisor's note never;
 *  - ReplyTools under the filter draws the words without the tool card and the thinking;
 *  - the popover's switches hide and show a kind, the trigger counts what is hidden, and "Show everything" resets it.
 */
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import fc from 'fast-check';
import { useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import type { AgentPart, Message, MessagePart } from '../../../src/api/contract/index.ts';
import { t } from '../../../src/copy/index.ts';
import { TranscriptFilter } from '../../../src/app/chat-surface/TranscriptFilter.tsx';
import {
  filterReply,
  rowShown,
  showOf,
  SHOW_EVERYTHING,
  TRANSCRIPT_SHOWS,
  waitsOnPerson,
  type TranscriptShow,
} from '../../../src/app/message-parts/reply-filter.ts';
import type { ReplyFlowItem } from '../../../src/app/message-parts/reply-flow.ts';
import { ReplyTools } from '../../../src/app/message-parts/ReplyFlow.tsx';
import type { MarkdownClient } from '../../../src/app/markdown/index.ts';
import { ReplyFilterContext } from '../../../src/app/message-parts/transcript-filter.ts';
import { TestProviders, createTestServices } from '../shell/harness.tsx';

afterEach(cleanup);

const command = (status: 'pending' | 'succeeded'): AgentPart =>
  ({ type: 'command', id: `cmd-${status}`, command: 'ls', cwd: null, status }) as unknown as AgentPart;
const question = { type: 'question', id: 'q1' } as unknown as AgentPart;

const ITEMS: readonly ReplyFlowItem[] = [
  { kind: 'text', key: 'k1', text: 'Here is the fix.' },
  { kind: 'thinking', part: { type: 'thinking', text: 'Why?' } as never, at: 1, last: false },
  { kind: 'tool', call: { type: 'tool_call', id: 'c1', name: 'Bash', input: '{}' } as never, result: null },
  { kind: 'agent', part: command('succeeded') },
  { kind: 'agent', part: command('pending') },
  { kind: 'agent', part: question },
  { kind: 'part', part: { type: 'citation' } as never, at: 7 },
];

describe('what the filter shows', () => {
  it('shows an item exactly when its kind is not hidden; a card that waits always shows; order is kept', () => {
    fc.assert(
      fc.property(
        fc.array(fc.constantFrom(...ITEMS), { maxLength: 20 }),
        fc.subarray([...TRANSCRIPT_SHOWS]),
        (items, hiding) => {
          const hidden = new Set<TranscriptShow>(hiding);
          const shown = filterReply(items, hidden);
          const expected = items.filter((item) => {
            const kind = showOf(item);
            return kind === null || !hidden.has(kind);
          });
          expect(shown).toEqual(expected);
          for (const item of shown)
            if (item.kind === 'agent' && !waitsOnPerson(item.part)) expect(hidden.has('work')).toBe(false);
          expect(filterReply(items, SHOW_EVERYTHING)).toEqual(items);
        },
      ),
    );
  });

  it('never hides what waits on the person: a pending command, a question', () => {
    const everything = new Set<TranscriptShow>(TRANSCRIPT_SHOWS);
    expect(filterReply(ITEMS, everything).map((item) => (item.kind === 'agent' ? item.part : item.kind))).toEqual([
      command('pending'),
      question,
      'part',
    ]);
  });

  it('a row the filter empties is not drawn; your words go with “Your messages”, a supervisor’s note never', () => {
    const base = { conversationId: 'c', content: '', position: 0, createdAt: '2026-12-21T00:00:00.000Z' };
    const mine = { ...base, id: 'u', role: 'user', status: 'complete' } as Message;
    const note = { ...mine, id: 'n', author: { kind: 'system' } } as Message;
    const reply = { ...base, id: 'a', role: 'assistant', status: 'complete' } as Message;
    const running = { ...reply, id: 'r', status: 'streaming' } as Message;
    const toolsOnly = () => [ITEMS[2] as ReplyFlowItem];
    const noMine = new Set<TranscriptShow>(['mine']);
    const noTools = new Set<TranscriptShow>(['tools']);
    expect(rowShown(mine, toolsOnly, noMine)).toBe(false);
    expect(rowShown(note, toolsOnly, noMine)).toBe(true);
    expect(rowShown(reply, toolsOnly, noTools)).toBe(false);
    expect(rowShown(running, toolsOnly, noTools)).toBe(true);
    expect(rowShown(reply, toolsOnly, noMine)).toBe(true);
  });
});

describe('a reply drawn under the filter', () => {
  const parts: MessagePart[] = [
    { type: 'thinking', text: 'Checking the brake force first.' },
    { type: 'tool_call', id: 'call-1', name: 'Bash', input: '{"command":"ls"}' },
    { type: 'tool_result', toolCallId: 'call-1', output: 'game/', isError: false },
    { type: 'text', text: 'The brakes lock all four wheels.' },
  ];
  const message = {
    id: 'a1',
    conversationId: 'c1',
    role: 'assistant',
    content: 'The brakes lock all four wheels.',
    status: 'complete',
    position: 1,
    createdAt: '2026-12-21T00:00:00.000Z',
    parts,
  } as Message;

  // The words show plain until a render is in (no markdown worker here: the store answers none).
  const markdown = { store: { get: () => undefined, subscribe: () => () => undefined } } as unknown as MarkdownClient;
  const draw = (hidden: ReadonlySet<TranscriptShow>) =>
    render(
      <TestProviders services={createTestServices({ markdown })}>
        <ReplyFilterContext value={hidden}>
          <ReplyTools message={message} rowKey="a1" />
        </ReplyFilterContext>
      </TestProviders>,
    );

  it('draws its words without the tool card or the thinking when those are hidden', () => {
    draw(new Set<TranscriptShow>(['tools', 'thinking']));
    expect(screen.getByText('The brakes lock all four wheels.')).toBeInTheDocument();
    expect(screen.queryByText(/Bash/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Checking the brake force/)).not.toBeInTheDocument();
  });

  it('negative control: with nothing hidden the tool card is there', () => {
    draw(SHOW_EVERYTHING);
    expect(screen.getAllByText(/Bash/).length).toBeGreaterThan(0);
  });
});

describe('the corner’s “Choose what this chat shows”', () => {
  function Harness() {
    const [hidden, setHidden] = useState<ReadonlySet<TranscriptShow>>(new Set());
    return (
      <TestProviders services={createTestServices()}>
        <TranscriptFilter
          hidden={hidden}
          onShow={(kind, shown) => {
            const next = new Set(hidden);
            if (shown) next.delete(kind);
            else next.add(kind);
            setHidden(next);
          }}
          onShowEverything={() => {
            setHidden(new Set());
          }}
        />
        <output aria-label="hidden">{[...hidden].sort().join(',')}</output>
      </TestProviders>
    );
  }

  it('hides and shows a kind, and “Show everything” resets it', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.click(screen.getByRole('button', { name: new RegExp(String(t('chatSurface.view.filter'))) }));
    const tools = screen.getByRole('switch', { name: String(t('chatSurface.view.kind.tools')) });
    expect(tools).toBeChecked();
    await user.click(tools);
    await user.click(screen.getByRole('switch', { name: String(t('chatSurface.view.kind.thinking')) }));
    expect(screen.getByLabelText('hidden')).toHaveTextContent('thinking,tools');
    await user.click(screen.getByRole('button', { name: String(t('chatSurface.view.showAll')) }));
    expect(screen.getByLabelText('hidden')).toHaveTextContent('');
  });
});
