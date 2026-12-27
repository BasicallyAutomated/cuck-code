/**
 * A Claude Code subagent's progress (2026-11-28: full Claude Code support): with `--forward-subagent-text` the
 * CLI sends the subagent's own messages with `parent_tool_use_id`; the parser shows their words and reasoning as the
 * reply's reasoning labelled with what the subagent was asked to do, and their calls labelled the same way, never as
 * the main answer's text. Negative control: before this, a forwarded subagent line came out as the answer's text.
 */
import { describe, expect, it } from 'vitest';
import { ClaudeStreamParser } from './claude-stream.ts';

const parse = (lines: readonly object[]) => {
  const parser = new ClaudeStreamParser((text) => text);
  return lines.flatMap((line) => parser.parse(JSON.stringify(line)));
};

const START = {
  type: 'assistant',
  message: {
    content: [
      { type: 'text', text: 'I will ask a subagent to map the tracks.' },
      { type: 'tool_use', id: 'task-1', name: 'Task', input: { description: 'Map the track files', prompt: 'Find …' } },
    ],
  },
};

describe('a Claude Code subagent’s progress', () => {
  it('its words are labelled reasoning, its calls labelled calls, and the main answer keeps only its own text', () => {
    const events = parse([
      START,
      {
        type: 'assistant',
        parent_tool_use_id: 'task-1',
        message: {
          content: [
            { type: 'text', text: 'Reading the track loader first.' },
            { type: 'tool_use', id: 'sub-read', name: 'Read', input: { file_path: 'src/sim/track.js' } },
          ],
        },
      },
      {
        type: 'user',
        parent_tool_use_id: 'task-1',
        message: { content: [{ type: 'tool_result', tool_use_id: 'sub-read', content: 'export function …' }] },
      },
    ]);
    const text = events.filter((event) => event.type === 'text.delta').map((event) => event.text);
    expect(text).toEqual(['I will ask a subagent to map the tracks.']);
    expect(events).toContainEqual({
      type: 'thinking.delta',
      text: '\n[Map the track files] Reading the track loader first.\n',
    });
    const calls = events.filter((event) => event.type === 'tool');
    expect(calls.map((call) => [call.name, call.target, call.ok])).toEqual([
      ['Task', expect.any(String), null],
      ['Read', 'Map the track files › src/sim/track.js', null],
      ['Read', 'Map the track files › src/sim/track.js', true],
    ]);
  });

  it('its calls say which subagent made them, and each call names its whole input (the supervisor’s loop check)', () => {
    const editLine = (id: string, old: string, parent?: string) => ({
      type: 'assistant',
      ...(parent === undefined ? {} : { parent_tool_use_id: parent }),
      message: {
        content: [
          {
            type: 'tool_use',
            id,
            name: 'Edit',
            input: { file_path: 'src/round.ts', old_string: old, new_string: 'y' },
          },
        ],
      },
    });
    const calls = parse([
      START,
      editLine('sub-1', 'a', 'task-1'),
      editLine('main-1', 'a'),
      editLine('main-2', 'b'),
      editLine('main-3', 'a'),
    ]).flatMap((event) => (event.type === 'tool' && event.name === 'Edit' ? [event] : []));
    expect(calls.map((call) => call.by ?? null)).toEqual(['task-1', null, null, null]);
    const keys = calls.map((call) => call.inputKey);
    expect(keys.every((key) => typeof key === 'string' && key.length === 16)).toBe(true);
    // One file, two different edits: two calls (by the target alone, the file, they were one).
    expect(keys[1]).not.toBe(keys[2]);
    expect(keys[1], 'the same edit again is the same call').toBe(keys[3]);
  });

  it('a subagent the parser did not see start is labelled "subagent"', () => {
    const events = parse([
      {
        type: 'assistant',
        parent_tool_use_id: 'unknown',
        message: { content: [{ type: 'thinking', thinking: 'Hmm.' }] },
      },
    ]);
    expect(events).toEqual([{ type: 'thinking.delta', text: '\n[subagent] Hmm.\n' }]);
  });
});

describe('a question shown as cards', () => {
  it('reads as a call that worked, not a failed one (the gate answers it with `questions_shown`)', () => {
    const events = parse([
      {
        type: 'assistant',
        message: { content: [{ type: 'tool_use', id: 'q1', name: 'AskUserQuestion', input: { questions: [] } }] },
      },
      {
        type: 'user',
        message: {
          content: [
            {
              type: 'tool_result',
              tool_use_id: 'q1',
              is_error: true,
              content: 'The person sees your questions as answer cards in the chat. … (questions_shown)',
            },
          ],
        },
      },
    ]);
    expect(events.filter((event) => event.type === 'tool').map((event) => event.ok)).toEqual([null, true]);
    // Control: any other refused call still reads as failed.
    const refused = parse([
      {
        type: 'assistant',
        message: { content: [{ type: 'tool_use', id: 'b1', name: 'Bash', input: { command: 'ls' } }] },
      },
      {
        type: 'user',
        message: { content: [{ type: 'tool_result', tool_use_id: 'b1', is_error: true, content: 'declined' }] },
      },
    ]);
    expect(refused.filter((event) => event.type === 'tool').map((event) => event.ok)).toEqual([null, false]);
  });
});
