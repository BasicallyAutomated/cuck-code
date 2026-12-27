/**
 * Claude Code's reasoning in a relayed turn (./on-claude-code.ts): the stream-JSON `thinking` blocks were skipped, so
 * a Claude Code run showed no reasoning at all. Now the parser forwards them (../engines/claude-stream.ts), the relay
 * hands them to the transcript (./relayed-turn.ts), which streams them as reasoning deltas and saves each on the model
 * step it belongs to; the reply's view (./view.ts) shows one part per call, live and rebuilt from the saved steps.
 */
import type { RuntimeEvent } from '@cuckcode/agent-runtime';
import { describe, expect, it } from 'vitest';
import type { MessagePart, StreamEvent } from '../../../src/api/contract/index.ts';
import { ClaudeStreamParser } from '../engines/claude-stream.ts';
import { transcriptInto } from './relayed-turn.ts';
import { partsOf, streamEventsOf, type ReplyStreamState } from './view.ts';

const line = (value: unknown): string => JSON.stringify(value);
const assistant = (...content: unknown[]): string => line({ type: 'assistant', message: { content } });

describe('Claude Code reasoning, relayed', () => {
  it('reaches the reply live and is saved on its steps, one part per call', () => {
    const parser = new ClaudeStreamParser((text) => text);
    const events: RuntimeEvent[] = [];
    const { sink, finalSteps } = transcriptInto((event) => events.push(event), 'run', 'turn');
    const lines = [
      assistant({ type: 'thinking', thinking: 'Read the file first.', signature: 'sig-1' }),
      assistant({ type: 'tool_use', id: 'tu-1', name: 'Read', input: { file_path: 'notes.md' } }),
      line({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'tu-1', is_error: false }] } }),
      assistant({ type: 'thinking', thinking: 'It says green.', signature: 'sig-2' }),
      assistant({ type: 'text', text: 'It passed.' }),
    ];
    for (const raw of lines) {
      for (const event of parser.parse(raw)) {
        if (event.type === 'thinking.delta') sink.thinking?.(event.text);
        else if (event.type === 'text.delta') sink.text(event.text);
        else if (event.type === 'tool') sink.tool(event.name, event.target, event.ok);
      }
    }
    const steps = finalSteps('claude');
    const thinkingOf = (parts: readonly MessagePart[]) =>
      parts.flatMap((part) => (part.type === 'thinking' ? [part.text] : []));

    // Saved: on the tool call's model step and on the reply's last step.
    expect(steps.flatMap((step) => (step.kind === 'model' ? [step.thinking ?? null] : []))).toEqual([
      'Read the file first.',
      'It says green.',
    ]);
    expect(thinkingOf(partsOf(steps, []))).toEqual(['Read the file first.', 'It says green.']);

    // Live: the transcript's events through the reply's view, ended as the session ends it.
    const state: ReplyStreamState = { seq: 0, parts: [], position: 2, messageId: 'run' };
    const out: StreamEvent[] = [];
    for (const event of events) out.push(...streamEventsOf(event, state));
    out.push(
      ...streamEventsOf(
        {
          type: 'turn.ended',
          turn: {
            id: 'turn',
            sessionId: 's',
            status: 'done',
            input: 'Is it green?',
            steps,
            startedAt: 0,
            endedAt: 1,
            error: null,
          },
        },
        state,
      ),
    );
    const completed = out.find((event) => event.type === 'message.completed');
    const parts = completed?.type === 'message.completed' ? (completed.message.parts ?? []) : [];
    expect(thinkingOf(parts)).toEqual(['Read the file first.', 'It says green.']);
    // Each is over (timed), so a finished reply never reads as cut off.
    for (const part of parts) if (part.type === 'thinking') expect(typeof part.durationMs).toBe('number');
  });

  it('keeps reasoning that resumes after text apart from the reasoning before it', () => {
    const events: RuntimeEvent[] = [];
    const { sink, finalSteps } = transcriptInto((event) => events.push(event), 'run', 'turn');
    sink.thinking?.('Think A.');
    sink.text('Partial. ');
    sink.thinking?.('Think B.');
    sink.text('Done.');
    const steps = finalSteps('claude');
    const saved = steps.flatMap((step) =>
      step.kind === 'model' && step.thinking !== undefined ? [step.thinking] : [],
    );
    expect(saved).toEqual(['Think A.\n\nThink B.']);
    const live = events.flatMap((event) => (event.type === 'thinking.delta' ? [event.text] : [])).join('');
    expect(live).toBe(saved[0]);
  });
});
