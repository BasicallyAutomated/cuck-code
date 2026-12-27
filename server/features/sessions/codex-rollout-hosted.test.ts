/**
 * The Codex parts of a rollout the one real file (../engines/testing/codex/rollout-0.171.0.jsonl) does not show: a
 * hosted web search in each shape Codex's documented Responses items take, and a `compacted` summary with and without
 * the `replacement_history` Codex writes beside it.
 *
 * UNVERIFIED AGAINST A REAL HISTORY: there is no ~/.codex on the machine this was written on, so these are fixtures
 * made from the documented session format (codex-rs `RolloutItem`: `compacted { message, replacement_history }`;
 * Responses `web_search_call { id, status, action: search | open_page | find_in_page }`), not lines Codex wrote. They
 * pin what this reader does with those shapes; whether a real history holds exactly them is still to be checked on a
 * machine that has one (../chat-harnesses/codex/import-plain-text.test.ts covers the same two parts end to end).
 */
import { describe, expect, it } from 'vitest';
import { readRollout } from './codex-rollout-parse.ts';

const TURN = 'turn-1';
let n = 0;
const line = (type: string, payload: object): string =>
  JSON.stringify({ timestamp: new Date(Date.UTC(2026, 11, 1, 9, 0, n++)).toISOString(), type, payload });
const user = (text: string): string =>
  line('response_item', {
    type: 'message',
    role: 'user',
    content: [{ type: 'input_text', text }],
    internal_chat_message_metadata_passthrough: { turn_id: TURN, content_item_kinds: ['user.text'] },
  });
const answer = (text: string): string =>
  line('response_item', {
    type: 'message',
    role: 'assistant',
    content: [{ type: 'output_text', text }],
    internal_chat_message_metadata_passthrough: { turn_id: TURN, content_item_kinds: ['unknown'] },
  });
const rollout = (...lines: string[]): Buffer =>
  Buffer.from(
    [
      line('session_meta', { id: 'thread-1', cwd: '/work/x' }),
      line('event_msg', { type: 'task_started', turn_id: TURN }),
      ...lines,
      line('event_msg', { type: 'task_complete', turn_id: TURN }),
    ].join('\n') + '\n',
  );
const read = (...lines: string[]) => readRollout(rollout(...lines), 0, 'quiet', Date.UTC(2026, 11, 1, 10));
const callsOf = (turn: { steps: readonly { kind: string; toolCalls?: readonly { name: string }[] }[] } | undefined) =>
  (turn?.steps ?? []).flatMap((step) => (step.kind === 'model' ? (step.toolCalls ?? []).map((call) => call.name) : []));

describe('a hosted web search, in each shape', () => {
  it.each([
    ['a search', { type: 'search', query: 'vitest docs' }],
    ['an opened page', { type: 'open_page', url: 'https://vitest.dev' }],
    ['a find in page', { type: 'find_in_page', url: 'https://vitest.dev', pattern: 'mock' }],
    ['no action at all (an older file)', undefined],
  ])('is a web_search call with %s, and the answer’s words stay', (_name, action) => {
    const found = read(
      user('find the vitest docs'),
      line('response_item', {
        type: 'web_search_call',
        id: 'ws_1',
        status: 'completed',
        ...(action === undefined ? {} : { action }),
      }),
      answer('They are at vitest.dev.'),
    );
    expect(found.turns).toHaveLength(1);
    expect(callsOf(found.turns[0])).toEqual(['web_search']);
    expect(found.turns[0]?.steps.some((step) => step.kind === 'model' && step.text === 'They are at vitest.dev.')).toBe(
      true,
    );
  });

  it('keeps a search that never finished (the turn was cut before its answer)', () => {
    const found = read(
      user('find it'),
      line('response_item', { type: 'web_search_call', id: 'ws_2', status: 'in_progress' }),
    );
    expect(callsOf(found.turns[0])).toEqual(['web_search']);
  });

  it('negative control: a message with no words and no tool is not a step', () => {
    const found = read(user('hello'), answer(''));
    expect(found.turns[0]?.steps).toEqual([]);
  });
});

describe('a compacted summary', () => {
  const words = (found: ReturnType<typeof read>) =>
    (found.turns[0]?.steps ?? []).flatMap((step) => (step.kind === 'model' ? [step.text] : [])).join('\n');

  it('is the answer’s plain text, marked, with its replacement history beside it (not turns of their own)', () => {
    const found = read(
      user('sum it up'),
      line('compacted', {
        message: 'The person asked about vitest; Codex found vitest.dev.',
        replacement_history: [
          { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'an old question' }] },
          { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'an old answer' }] },
        ],
      }),
      answer('Done.'),
    );
    expect(found.turns).toHaveLength(1);
    expect(words(found)).toContain('The person asked about vitest; Codex found vitest.dev.');
    expect(words(found)).toContain('Done.');
    expect(found.turns[0]?.input).toBe('sum it up');
    expect(words(found)).not.toContain('an old question');
  });

  it('with an empty message (remote compaction) adds nothing and breaks nothing', () => {
    const found = read(user('go on'), line('compacted', { message: '', replacement_history: [] }), answer('Going on.'));
    expect(found.turns).toHaveLength(1);
    expect(words(found)).toBe('Going on.');
  });
});
