/**
 * A reply's reasoning, words, calls and results in the order they came, live and saved alike (2026-11-29, the owner:
 *).
 *
 * Both engines, through the reply's real view (./view.ts): a Claude Code run's stream-JSON through its parser
 * (../engines/claude-stream.ts) and the relay's transcript (./relayed-turn.ts), and this app's own agent's events as
 * its loop emits them. Each sequence interleaves reasoning, a call, more reasoning, words, another call and more words;
 * the live reply (its stream events, as a page applies them) and the saved one (`messagesOf` over the turn's steps)
 * must both read in that order, the same parts with the same texts, so nothing moves when the turn ends.
 */
import type { RuntimeEvent, Step, Turn } from '@cuckcode/agent-runtime';
import { describe, expect, it } from 'vitest';
import type { Message, MessagePart, StreamEvent } from '../../../src/api/contract/index.ts';
import { ClaudeStreamParser } from '../engines/claude-stream.ts';
import { transcriptInto } from './relayed-turn.ts';
import { messagesOf, streamEventsOf, type ReplyStreamState } from './view.ts';

const line = (value: unknown): string => JSON.stringify(value);
const assistant = (...content: unknown[]): string => line({ type: 'assistant', message: { content } });
const result = (id: string): string =>
  line({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, is_error: false }] } });

/** A part as the order is read: its kind and, for reasoning and words, its text. */
function shape(part: MessagePart): string {
  if (part.type === 'thinking') return `thinking:${part.text}`;
  if (part.type === 'text') return `text:${part.text}`;
  if (part.type === 'tool_call') return `call:${part.name}`;
  if (part.type === 'tool_result') return 'result';
  return part.type;
}

/**
 * What a page sees of the live reply, in the order it arrives: each new part where it lands, each delta's words in the
 * newest text part (the stream's rule, src/api/contract/stream.ts).
 */
interface LiveView {
  readonly parts: MessagePart[];
  /** Each new part and each run of deltas, in arrival order (`words:` the deltas between two new parts). */
  readonly arrivals: string[];
  readonly terminal: Message | null;
  readonly content: string;
}

function live(events: readonly RuntimeEvent[], turn: Turn): LiveView {
  const state: ReplyStreamState = { seq: 0, parts: [], position: 2, messageId: 'run' };
  const out: StreamEvent[] = [];
  for (const event of [...events, { type: 'turn.ended', turn } as const]) out.push(...streamEventsOf(event, state));
  const parts: MessagePart[] = [];
  const arrivals: string[] = [];
  let content = '';
  let terminal: Message | null = null;
  for (const event of out) {
    if (event.type === 'message.part') {
      const isNew = event.index === parts.length;
      parts[event.index] = event.part;
      if (isNew) arrivals.push(event.part.type);
    } else if (event.type === 'message.delta') {
      content += event.delta;
      const at = parts.findLastIndex((part) => part.type === 'text');
      const open = parts[at];
      if (open?.type === 'text') parts[at] = { type: 'text', text: open.text + event.delta };
      if (arrivals.at(-1) !== 'words') arrivals.push('words');
    } else if (event.type === 'message.completed') terminal = event.message;
  }
  return { parts, arrivals, terminal, content };
}

const turnOf = (steps: readonly Step[]): Turn => ({
  id: 'turn',
  sessionId: 's',
  status: 'done',
  input: 'Is the server up?',
  steps,
  startedAt: 0,
  endedAt: 1,
  error: null,
});

/** The saved reply: the turn's two messages as a page lists them. */
const saved = (steps: readonly Step[]): Message => messagesOf(turnOf(steps), 0)[1];

describe('a reply in the order it came', () => {
  it('on Claude Code: reasoning, a call, reasoning, words, a call, words, live and saved', () => {
    const parser = new ClaudeStreamParser((text) => text);
    const events: RuntimeEvent[] = [];
    const { sink, finalSteps } = transcriptInto((event) => events.push(event), 'run', 'turn');
    const lines = [
      assistant({ type: 'thinking', thinking: 'Read the config first.', signature: 's1' }),
      assistant({ type: 'tool_use', id: 'tu-1', name: 'Read', input: { file_path: 'app.json' } }),
      result('tu-1'),
      assistant({ type: 'thinking', thinking: 'It names port 3000.', signature: 's2' }),
      assistant({ type: 'text', text: 'The port is 3000.' }),
      assistant({ type: 'tool_use', id: 'tu-2', name: 'Bash', input: { command: 'curl localhost:3000' } }),
      result('tu-2'),
      assistant({ type: 'text', text: 'It answers.' }),
    ];
    for (const raw of lines)
      for (const event of parser.parse(raw)) {
        if (event.type === 'thinking.delta') sink.thinking?.(event.text);
        else if (event.type === 'text.delta') sink.text(event.text);
        else if (event.type === 'tool') sink.tool(event.name, event.target, event.ok);
      }
    const steps = finalSteps('claude');
    const order = [
      'thinking:Read the config first.',
      'call:Read',
      'result',
      'thinking:It names port 3000.',
      'text:The port is 3000.',
      'call:Bash',
      'result',
      'text:\n\nIt answers.',
    ];

    const reply = live(events, turnOf(steps));
    // Live, as it arrives: the words come where they were written, between the calls, not after all of them.
    expect(reply.arrivals).toEqual([
      'thinking',
      'tool_call',
      'tool_result',
      'thinking',
      'text',
      'words',
      'tool_call',
      'tool_result',
      'text',
      'words',
    ]);
    expect(reply.parts.map(shape)).toEqual(order);
    expect(reply.terminal?.parts?.map(shape)).toEqual(order);
    // Saved: the same parts in the same order, so the reply does not rearrange itself when it ends or on a reload.
    const stored = saved(steps);
    expect(stored.parts?.map(shape)).toEqual(order);
    expect(stored.content).toBe('The port is 3000.\n\nIt answers.');
    expect(reply.content).toBe(stored.content);
  });

  it("on this app's own agent: the same order, words cut by their calls, live and saved", () => {
    const call = (id: string, name: string) => ({ id, name, input: { path: 'a.ts' } });
    const model = (index: number, text: string, calls: ReturnType<typeof call>[], thinking?: string): Step => ({
      kind: 'model',
      index,
      text,
      toolCalls: calls,
      stopReason: calls.length > 0 ? 'tool_use' : 'end_turn',
      modelId: 'm',
      tier: null,
      ...(thinking === undefined ? {} : { thinking, thinkingMs: 0 }),
    });
    const tool = (index: number, id: string, name: string): Step => ({
      kind: 'tool',
      index,
      call: call(id, name),
      outcome: { ok: true, value: 'ok' },
      decision: 'mode',
      durationMs: 1,
    });
    const steps: Step[] = [
      model(0, '', [call('c1', 'read_file')], 'Look at a.ts.'),
      tool(1, 'c1', 'read_file'),
      model(2, 'It exports one function.', [call('c2', 'edit_file')], 'One export.'),
      tool(3, 'c2', 'edit_file'),
      model(4, 'Done: renamed.', []),
    ];
    // As its loop emits them: each call's reasoning and words as they stream, then its step, then its tools' steps.
    const events: RuntimeEvent[] = [
      { type: 'turn.started', turnId: 'turn', sessionId: 's' },
      { type: 'thinking.delta', turnId: 'turn', text: 'Look at ', at: 1 },
      { type: 'thinking.delta', turnId: 'turn', text: 'a.ts.', at: 1 },
      { type: 'step', turnId: 'turn', step: steps[0] as Step },
      { type: 'step', turnId: 'turn', step: steps[1] as Step },
      { type: 'thinking.delta', turnId: 'turn', text: 'One export.', at: 2 },
      { type: 'text.delta', turnId: 'turn', text: 'It exports ' },
      { type: 'text.delta', turnId: 'turn', text: 'one function.' },
      { type: 'step', turnId: 'turn', step: steps[2] as Step },
      { type: 'step', turnId: 'turn', step: steps[3] as Step },
      { type: 'text.delta', turnId: 'turn', text: 'Done: ' },
      { type: 'text.delta', turnId: 'turn', text: 'renamed.' },
      { type: 'step', turnId: 'turn', step: steps[4] as Step },
    ];
    const order = [
      'thinking:Look at a.ts.',
      'call:read_file',
      'result',
      'thinking:One export.',
      'text:It exports one function.',
      'call:edit_file',
      'result',
      'text:\n\nDone: renamed.',
    ];

    const reply = live(events, turnOf(steps));
    expect(reply.arrivals).toEqual([
      'thinking',
      'tool_call',
      'tool_result',
      'thinking',
      'text',
      'words',
      'tool_call',
      'tool_result',
      'text',
      'words',
    ]);
    expect(reply.parts.map(shape)).toEqual(order);
    expect(reply.terminal?.parts?.map(shape)).toEqual(order);
    const stored = saved(steps);
    expect(stored.parts?.map(shape)).toEqual(order);
    expect(reply.content).toBe(stored.content);
    expect(stored.content).toBe('It exports one function.\n\nDone: renamed.');
  });
});
