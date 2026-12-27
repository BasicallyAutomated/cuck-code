/** The export parsers (src/features/agents/import/parse.ts): ChatGPT and Claude files, their branches, bad input. */
import { describe, expect, it } from 'vitest';
import { detectSource, parseExport, parseExportText } from '../../../../src/features/agents/import/parse.ts';

/** A ChatGPT message node. */
function node(id: string, parent: string | null, children: readonly string[], message: unknown) {
  return { id, parent, children, message };
}

function gptMessage(role: string, parts: readonly unknown[], extra: Record<string, unknown> = {}) {
  return { author: { role }, create_time: 1_700_000_000, content: { content_type: 'text', parts }, ...extra };
}

/** root → system → user → (assistant A | assistant B → user 2); current node = user 2 (the second branch). */
const CHATGPT = [
  {
    id: 'gpt-1',
    conversation_id: 'conv-gpt-1',
    title: 'Trip to Lisbon',
    create_time: 1_699_999_000.5,
    current_node: 'u2',
    mapping: {
      root: node('root', null, ['sys'], null),
      sys: node('sys', 'root', ['u1'], gptMessage('system', ['You are helpful.'])),
      u1: node('u1', 'sys', ['a1', 'a2'], gptMessage('user', ['Plan three days in Lisbon.'])),
      a1: node('a1', 'u1', [], gptMessage('assistant', ['First draft.'])),
      a2: node(
        'a2',
        'u1',
        ['u2'],
        gptMessage('assistant', ['Day 1: Alfama.', { asset_pointer: 'file-1' }, 'Day 2: Belém.']),
      ),
      u2: node('u2', 'a2', [], gptMessage('user', ['Thanks!'])),
    },
  },
];

describe('ChatGPT exports', () => {
  it('follows current_node up to the root: the active branch only, system messages left out', () => {
    const result = parseExport(CHATGPT);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.source).toBe('chatgpt');
    const [conversation] = result.conversations;
    expect(conversation?.sourceId).toBe('conv-gpt-1');
    expect(conversation?.title).toBe('Trip to Lisbon');
    expect(conversation?.createdAt).toBe(new Date(1_699_999_000_500).toISOString());
    expect(conversation?.messages.map((message) => [message.role, message.content])).toEqual([
      ['user', 'Plan three days in Lisbon.'],
      ['assistant', 'Day 1: Alfama.\n\nDay 2: Belém.'],
      ['user', 'Thanks!'],
    ]);
    expect(conversation?.messages[0]?.createdAt).toBe(new Date(1_700_000_000_000).toISOString());
  });

  it('without current_node follows the newest child from the root', () => {
    const [first] = CHATGPT;
    const { current_node: _current, ...rest } = first as Record<string, unknown>;
    const result = parseExport([rest]);
    if (!result.ok) throw new Error('expected a result');
    expect(result.conversations[0]?.messages.map((message) => message.content)).toEqual([
      'Plan three days in Lisbon.',
      'Day 1: Alfama.\n\nDay 2: Belém.',
      'Thanks!',
    ]);
  });

  it('skips hidden, tool, non-text and empty messages; derives a missing title from the first user message', () => {
    const long = 'Explain how a heat pump works in winter, in plain words, for a curious ten-year-old reader';
    const result = parseExport([
      {
        id: 'gpt-2',
        title: '   ',
        current_node: 'a',
        mapping: {
          u: node('u', null, ['h'], gptMessage('user', [long])),
          h: node(
            'h',
            'u',
            ['t'],
            gptMessage('assistant', ['hidden'], { metadata: { is_visually_hidden_from_conversation: true } }),
          ),
          t: node('t', 'h', ['c'], gptMessage('tool', ['search results'])),
          c: node('c', 't', ['e'], {
            author: { role: 'assistant' },
            content: { content_type: 'code', text: 'print(1)' },
          }),
          e: node('e', 'c', ['a'], gptMessage('assistant', ['   '])),
          a: node('a', 'e', [], gptMessage('assistant', ['It moves heat.'], { create_time: 'not a number' })),
        },
      },
    ]);
    if (!result.ok) throw new Error('expected a result');
    const [conversation] = result.conversations;
    expect(conversation?.messages.map((message) => message.content)).toEqual([long, 'It moves heat.']);
    expect(conversation?.title.endsWith('…')).toBe(true);
    expect(conversation?.title.length).toBeLessThanOrEqual(61);
    expect(conversation?.messages[1]?.createdAt).toBeNull();
    expect(conversation?.sourceId).toBe('gpt-2');
  });

  it('survives a cycle in the parent chain and conversations without text (counted as skipped)', () => {
    const result = parseExport([
      ...CHATGPT,
      {
        title: 'Loop',
        current_node: 'x',
        mapping: {
          x: node('x', 'y', [], gptMessage('user', ['Hello'])),
          y: node('y', 'x', ['x'], gptMessage('assistant', ['Hi'])),
        },
      },
      { title: 'Empty', mapping: { r: node('r', null, [], null) } },
      'not a conversation',
    ]);
    if (!result.ok) throw new Error('expected a result');
    expect(result.conversations.map((conversation) => conversation.title)).toEqual(['Trip to Lisbon', 'Loop']);
    expect(result.conversations[1]?.sourceId).toBe('chatgpt-2');
    expect(result.skippedCount).toBe(2);
  });
});

describe('Claude exports', () => {
  const CLAUDE = [
    {
      uuid: 'claude-uuid-1',
      name: 'Release notes',
      created_at: '2026-03-01T09:30:00.000000+00:00',
      chat_messages: [
        { uuid: 'm1', sender: 'human', text: 'Draft release notes for 4.2.', created_at: '2026-03-01T09:30:05Z' },
        {
          uuid: 'm2',
          sender: 'assistant',
          text: '',
          content: [{ type: 'text', text: 'Here they are.' }, { type: 'tool_use' }],
        },
        { uuid: 'm3', sender: 'system', text: 'ignored' },
        { uuid: 'm4', sender: 'human', text: '   ' },
      ],
    },
  ];

  it('maps human and assistant messages, text or text blocks, with their times', () => {
    const result = parseExport(CLAUDE);
    if (!result.ok) throw new Error('expected a result');
    expect(result.source).toBe('claude');
    const [conversation] = result.conversations;
    expect(conversation).toMatchObject({ sourceId: 'claude-uuid-1', title: 'Release notes' });
    expect(conversation?.createdAt).toBe('2026-03-01T09:30:00.000Z');
    expect(conversation?.messages).toEqual([
      { role: 'user', content: 'Draft release notes for 4.2.', createdAt: '2026-03-01T09:30:05.000Z' },
      { role: 'assistant', content: 'Here they are.', createdAt: null },
    ]);
  });

  it('accepts a wrapped list and falls back to a positional id', () => {
    const result = parseExport({
      conversations: [{ name: '', chat_messages: [{ sender: 'human', text: 'Hi there' }] }],
    });
    if (!result.ok) throw new Error('expected a result');
    expect(result.conversations[0]).toMatchObject({ sourceId: 'claude-1', title: 'Hi there', createdAt: null });
  });
});

describe('what is not an export', () => {
  it('reports invalid JSON, an unknown shape and an empty file', () => {
    expect(parseExportText('{ not json')).toEqual({ ok: false, reason: 'not_json' });
    expect(parseExportText('{"hello": 1}')).toEqual({ ok: false, reason: 'unknown_format' });
    expect(parseExportText('[{"foo": 1}]')).toEqual({ ok: false, reason: 'unknown_format' });
    expect(parseExportText('"text"')).toEqual({ ok: false, reason: 'unknown_format' });
    expect(parseExportText('[]')).toEqual({ ok: false, reason: 'empty' });
    expect(parseExportText(JSON.stringify([{ chat_messages: [] }]))).toEqual({ ok: false, reason: 'empty' });
  });

  it('detects the source from the first record that looks like one', () => {
    expect(detectSource([null, 1, { mapping: {} }])).toBe('chatgpt');
    expect(detectSource([{ chat_messages: [] }])).toBe('claude');
    expect(detectSource([{}])).toBeNull();
  });
});
