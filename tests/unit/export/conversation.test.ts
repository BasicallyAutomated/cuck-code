/**
 * The conversation file writers (src/app/export/conversation.ts): Markdown with each option on and off, the JSON
 * envelope, the active branch, links and fences that survive what they wrap.
 */
import { describe, expect, it } from 'vitest';
import type { Conversation, Message } from '../../../src/api/contract/index.ts';
import {
  activeBranch,
  conversationJson,
  conversationMarkdown,
  fenced,
  formatDateTime,
  markdownLink,
} from '../../../src/app/export/conversation.ts';
import { fileNameOf, type ConversationOptions } from '../../../src/app/export/formats.ts';
import { t } from '../../../src/copy/index.ts';

const AT = '2026-10-17T12:00:00.000Z';
const NOW = new Date('2026-10-17T13:00:00.000Z');

const conversation: Conversation = {
  id: 'c-1',
  kind: 'assistant',
  title: 'Trip plan',
  preview: '',
  updatedAt: AT,
  createdAt: AT,
  messageCount: 2,
  participants: [],
  unreadCount: 0,
  pinned: false,
  lastReadMessageId: null,
};

const question: Message = {
  id: 'm-1',
  conversationId: 'c-1',
  role: 'user',
  content: 'Where should we go?',
  status: 'complete',
  position: 1,
  createdAt: AT,
  author: { kind: 'user', id: 'person-me' },
  parts: [
    { type: 'text', text: 'Where should we go?' },
    {
      type: 'attachment',
      attachment: {
        id: 'f-1',
        name: 'map [old].png',
        mimeType: 'image/png',
        sizeBytes: 10,
        url: 'https://files.example/map.png',
        createdAt: AT,
      },
    },
  ],
};

const reply: Message = {
  id: 'm-2',
  conversationId: 'c-1',
  role: 'assistant',
  content: 'Try the coast.\n\n```js\nconst a = 1;\n```',
  status: 'complete',
  position: 2,
  createdAt: AT,
  model: 'swift-2',
  author: { kind: 'assistant', id: 'assistant' },
  parts: [
    { type: 'thinking', text: 'They like quiet places.' },
    { type: 'tool_call', id: 'call-1', name: 'search', input: '{"q":"```quiet```"}' },
    { type: 'tool_result', toolCallId: 'call-1', output: 'timeout', isError: true },
    { type: 'text', text: 'Try the coast.' },
    { type: 'citation', id: 's-1', title: 'Guide', url: 'https://guide.example/coast', snippet: 'Calm in April.' },
    { type: 'document', documentId: 'd-1', action: 'created', title: 'Itinerary', version: 3, summary: 'A plan' },
  ],
};

const ALL: ConversationOptions = {
  metadata: true,
  attachments: true,
  citations: true,
  toolCalls: true,
  thinking: true,
};
const NONE: ConversationOptions = {
  metadata: false,
  attachments: false,
  citations: false,
  toolCalls: false,
  thinking: false,
};

describe('conversationMarkdown', () => {
  it('writes every part when every option is on', () => {
    const file = conversationMarkdown({ conversation, messages: [question, reply] }, ALL, NOW);
    expect(file.startsWith('# Trip plan\n')).toBe(true);
    expect(file).toContain(t('exporting.file.exported', { date: formatDateTime(NOW.toISOString()) }));
    expect(file).toContain(t('exporting.file.messages.other', { count: '2' }));
    expect(file).toContain(`## ${t('exporting.file.author.user')} · ${formatDateTime(AT)}`);
    expect(file).toContain(t('exporting.file.model', { model: 'swift-2' }));
    expect(file).toContain(`> **${t('exporting.file.thinking')}**`);
    expect(file).toContain('> They like quiet places.');
    expect(file).toContain(`**${t('exporting.file.toolCall', { name: 'search' })}**`);
    // The input holds a triple backtick: its fence is longer.
    expect(file).toContain('````json\n{"q":"```quiet```"}\n````');
    expect(file).toContain(t('exporting.file.toolFailed'));
    expect(file).toContain('```js\nconst a = 1;\n```');
    expect(file).toContain('1. [Guide](https://guide.example/coast) · Calm in April.');
    expect(file).toContain('- [map \\[old\\].png](https://files.example/map.png)');
    expect(file).toContain(t('exporting.file.document', { title: 'Itinerary', version: '3' }));
  });

  it('leaves out each optional part when its option is off, but keeps text and references', () => {
    const file = conversationMarkdown({ conversation, messages: [question, reply] }, NONE, NOW);
    expect(file).not.toContain(t('exporting.file.exported', { date: formatDateTime(NOW.toISOString()) }));
    expect(file).toContain(`## ${t('exporting.file.author.assistant')}\n`);
    expect(file).not.toContain(t('exporting.file.thinking'));
    expect(file).not.toContain('search');
    expect(file).not.toContain('guide.example');
    expect(file).not.toContain('map.png');
    expect(file).not.toContain('swift-2');
    expect(file).toContain('Try the coast.');
    expect(file).toContain(t('exporting.file.document', { title: 'Itinerary', version: '3' }));
  });

  it('says when a message was deleted, and names an untitled conversation', () => {
    const deleted: Message = { ...question, content: '', parts: [], deletedAt: AT };
    const file = conversationMarkdown({ conversation: { ...conversation, title: '  ' }, messages: [deleted] }, NONE);
    expect(file).toContain(`# ${t('exporting.file.untitled')}`);
    expect(file).toContain(t('exporting.file.deleted'));
  });

  it('names people in a group conversation', () => {
    const group: Conversation = {
      ...conversation,
      kind: 'group',
      participants: [
        {
          id: 'person-sam',
          kind: 'user',
          displayName: 'Sam Rivera',
          avatarUrl: null,
          presence: 'online',
          role: 'member',
        },
      ],
    };
    const fromSam: Message = { ...question, author: { kind: 'user', id: 'person-sam' } };
    expect(conversationMarkdown({ conversation: group, messages: [fromSam] }, NONE)).toContain('## Sam Rivera');
  });
});

describe('conversationJson', () => {
  it('wraps the contract shapes, unchanged, in a versioned envelope', () => {
    const parsed = JSON.parse(conversationJson({ conversation, messages: [question, reply] }, NOW)) as Record<
      string,
      unknown
    >;
    expect(parsed).toEqual({
      kind: 'conversation',
      version: 1,
      exportedAt: NOW.toISOString(),
      conversation,
      messages: [question, reply],
    });
  });
});

describe('helpers', () => {
  it('keeps the active branch in order', () => {
    const regenerated: Message = { ...reply, id: 'm-3', replacesMessageId: 'm-2' };
    expect(activeBranch([regenerated, reply, question, question]).map((m) => m.id)).toEqual(['m-1', 'm-3']);
  });

  it('fences, links and file names', () => {
    expect(fenced('a')).toBe('```\na\n```');
    expect(fenced('``` x')).toBe('````\n``` x\n````');
    expect(markdownLink('a b', 'https://x.example/a b')).toBe('[a b](<https://x.example/a b>)');
    expect(fileNameOf('Trip plan: Spring!', 'conversation', 'md')).toBe('trip-plan-spring.md');
    expect(fileNameOf('Café crème', 'x', 'html')).toBe('cafe-creme.html');
    expect(fileNameOf('***', 'conversation', 'json')).toBe('conversation.json');
  });
});
