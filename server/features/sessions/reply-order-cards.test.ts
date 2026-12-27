/**
 * The rest of a reply's order (./reply-order.test.ts): a card stays where it was shown once the reply is saved, and a
 * page streams each stretch of the reply's words into a render document of its own.
 *
 *  - Cards are not steps, so a saved reply reads them back from the reply's saved events (./cards.ts). The live
 *    registry stamps each with how many steps came before it (./live.ts › stampedEvent): the saved reply draws it
 *    between the same steps the live one did, not first (a card saved before the stamp still goes first).
 *  - The page's API worker routes each delta to the newest text part's document (src/api/worker/reply-text-docs.ts),
 *    ends a stretch's document when its part is sent again whole, and leaves the reply's own document empty.
 */
import type { Part, RuntimeEvent, Step, Turn } from '@cuckcode/agent-runtime';
import { describe, expect, it } from 'vitest';
import type { MessagePart, StreamEvent } from '../../../src/api/contract/index.ts';
import { ReplyTextDocs } from '../../../src/api/worker/reply-text-docs.ts';
import type { DeltaPortMessage } from '../../../src/workers/markdown/protocol.ts';
import { textDocKey } from '../../../src/workers/markdown/protocol.ts';
import { placedCardsOf } from './cards.ts';
import { stampedEvent } from './live.ts';
import { messagesOf, streamEventsOf, type ReplyStreamState } from './view.ts';

const call = { id: 'c1', name: 'edit_file', input: { path: 'a.ts' } };
const steps: Step[] = [
  {
    kind: 'model',
    index: 0,
    text: 'I will rename it.',
    toolCalls: [call],
    stopReason: 'tool_use',
    modelId: 'm',
    tier: null,
    thinking: 'One export.',
    thinkingMs: 0,
  },
  { kind: 'tool', index: 1, call, outcome: { ok: true, value: 'ok' }, decision: 'person', durationMs: 1 },
  { kind: 'model', index: 2, text: 'Done.', toolCalls: [], stopReason: 'end_turn', modelId: 'm', tier: null },
];
const turn: Turn = {
  id: 'turn',
  sessionId: 's',
  status: 'done',
  input: 'Rename it',
  steps,
  startedAt: 0,
  endedAt: 1,
  error: null,
};
const card = (status: 'pending' | 'allowed'): Part =>
  ({
    type: 'permission_request',
    id: 'perm-1',
    action: 'edit',
    tool: 'edit_file',
    target: 'a.ts',
    cwd: null,
    sessionRule: 'edit_file',
    options: ['allow_once', 'deny'],
    status,
    decision: status === 'allowed' ? 'allow_once' : null,
  }) as unknown as Part;

/** The turn's events as its loop emits them: reasoning and words, the call's step, the card, the tool, the end. */
const emitted: RuntimeEvent[] = [
  { type: 'turn.started', turnId: 'turn', sessionId: 's' },
  { type: 'thinking.delta', turnId: 'turn', text: 'One export.', at: 1 },
  { type: 'text.delta', turnId: 'turn', text: 'I will ' },
  { type: 'text.delta', turnId: 'turn', text: 'rename it.' },
  { type: 'step', turnId: 'turn', step: steps[0] as Step },
  { type: 'part', turnId: 'turn', part: card('pending') },
  { type: 'part', turnId: 'turn', part: card('allowed') },
  { type: 'step', turnId: 'turn', step: steps[1] as Step },
  { type: 'text.delta', turnId: 'turn', text: 'Done.' },
  { type: 'step', turnId: 'turn', step: steps[2] as Step },
];

/** The events as the live registry keeps them (each card stamped with the steps before it). */
function kept(events: readonly RuntimeEvent[]): RuntimeEvent[] {
  let shown = 0;
  return events.map((event) => {
    const stamped = stampedEvent(shown, event);
    shown = stamped.steps;
    return stamped.event;
  });
}

const kinds = (parts: readonly MessagePart[] | undefined): string[] =>
  (parts ?? []).map((part) => (part.type === 'text' ? `text:${part.text}` : part.type));

function streamed(events: readonly RuntimeEvent[]): StreamEvent[] {
  const state: ReplyStreamState = { seq: 0, parts: [], position: 2, messageId: 'run' };
  return [...events, { type: 'turn.ended', turn } as const].flatMap((event) => streamEventsOf(event, state));
}

describe("a reply's cards and words, where they came", () => {
  it('keeps a card between the steps it was shown between, live and saved', () => {
    const events = kept(emitted);
    const live = streamed(events).find((event) => event.type === 'message.completed');
    const order = [
      'thinking',
      'text:I will rename it.',
      'tool_call',
      'permission_request',
      'tool_result',
      'text:\n\nDone.',
    ];
    expect(live?.type === 'message.completed' ? kinds(live.message.parts) : []).toEqual(order);

    const cards = placedCardsOf(events.map((event) => ({ runKey: 'run', event }))).get('turn') ?? [];
    // First shown after one step; the decided card replaces it there.
    expect(cards.map((placed) => placed.afterStep)).toEqual([1]);
    expect((cards[0]?.part as { status?: string } | undefined)?.status).toBe('allowed');
    expect(kinds(messagesOf(turn, 0, cards)[1].parts)).toEqual(order);
  });

  it('draws a card saved before cards were stamped first, as before', () => {
    const cards = placedCardsOf(emitted.map((event) => ({ runKey: 'run', event }))).get('turn') ?? [];
    expect(cards.map((placed) => placed.afterStep)).toEqual([null]);
    expect(kinds(messagesOf(turn, 0, cards)[1].parts)[0]).toBe('permission_request');
  });

  it("streams each stretch of words into its own document, and nothing into the reply's own", () => {
    const sent: DeltaPortMessage[] = [];
    const docs = new ReplyTextDocs('run', (message) => sent.push(message));
    for (const event of streamed(kept(emitted))) {
      if (event.type === 'message.part') docs.part(event.index, event.part);
      else if (event.type === 'message.delta') docs.append(event.seq, event.delta);
      else if (event.type === 'message.completed') docs.end('complete', event.message.parts);
    }
    const first = textDocKey('run', 1);
    const last = textDocKey('run', 5);
    expect(sent).toEqual([
      { type: 'stream.open', docId: first, initialText: '' },
      { type: 'stream.append', docId: first, seq: 1, delta: 'I will ' },
      { type: 'stream.append', docId: first, seq: 2, delta: 'rename it.' },
      // Sent again whole once its step came: its document ends with its saved text.
      { type: 'stream.end', docId: first, status: 'complete', content: 'I will rename it.' },
      { type: 'stream.open', docId: last, initialText: '' },
      { type: 'stream.append', docId: last, seq: 3, delta: '\n\nDone.' },
      { type: 'stream.end', docId: last, status: 'complete', content: '\n\nDone.' },
    ]);
    expect(docs.used).toBe(true);
  });
});
