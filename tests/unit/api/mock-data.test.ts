/**
 * The stub data itself: deterministic per seed, internally consistent (records ⇄ threads), varied enough
 * to exercise the timeline (lists, tables, fences in many languages, links, footnotes, very long rows,
 * non-Latin scripts), and stream scripts that are well-formed token streams.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { StreamEvent } from '../../../src/api/contract/index.ts';
import {
  GENERATED_CONVERSATION_COUNT,
  MOCK_CONVERSATION_IDS,
  STREAM_REPLY_TEXT,
  createChatMocks,
  generateConversations,
  generateMessage,
  generateThread,
  messageId,
  positionOfMessageId,
  regenerateMessageStream,
  sendMessageStream,
  titleFromMessage,
} from '../../../src/mocks/chat.mock.ts';
import { CODE_LANGUAGES, plainExcerpt, tokenize } from '../../../src/mocks/content.ts';
import { createMockDataset } from '../../../src/mocks/index.ts';
import { resolvePlaceholders, resolveText } from '../../../src/mocks/placeholders.ts';
import { brand } from '#brand';

type Delta = Extract<StreamEvent, { type: 'message.delta' }>;
const isDelta = (event: StreamEvent): event is Delta => event.type === 'message.delta';

describe('determinism', () => {
  it('the same seed yields the same dataset; another seed yields another', () => {
    expect(createMockDataset(3)).toEqual(createMockDataset(3));
    const titles = (seed: number) => generateConversations(seed, 10).map((conversation) => conversation.title);
    expect(titles(3)).not.toEqual(titles(4));
  });

  it('a message is a pure function of (seed, conversation, position)', () => {
    const thread = generateThread(5, 30, 'conv-x');
    for (const message of thread) expect(generateMessage(5, 'conv-x', message.position, 30)).toEqual(message);
    expect(positionOfMessageId('conv-x', messageId('conv-x', 17))).toBe(17);
    expect(positionOfMessageId('conv-x', messageId('conv-y', 17))).toBeUndefined();
  });
});

describe('conversations', () => {
  const { conversations } = createChatMocks(1);

  it('include exactly-10,000, several small, and an empty conversation', () => {
    const byId = new Map(conversations.map((conversation) => [conversation.id, conversation]));
    expect(byId.get(MOCK_CONVERSATION_IDS.huge)?.messageCount).toBe(10_000);
    expect(byId.get(MOCK_CONVERSATION_IDS.empty)?.messageCount).toBe(0);
    expect(
      conversations.filter((conversation) => conversation.messageCount > 0 && conversation.messageCount <= 12).length,
    ).toBeGreaterThanOrEqual(4);
    expect(conversations).toHaveLength(Object.keys(MOCK_CONVERSATION_IDS).length + GENERATED_CONVERSATION_COUNT);
    expect(new Set(conversations.map((conversation) => conversation.id)).size).toBe(conversations.length);
  });

  it('are in canonical ascending (updatedAt, id) order', () => {
    const keys = conversations.map((conversation) => `${conversation.updatedAt}|${conversation.id}`);
    expect(keys).toEqual([...keys].sort());
  });

  it('records agree with their threads (count, timestamps, preview)', () => {
    for (const record of conversations) {
      if (record.messageCount === 0) {
        expect(record.preview).toBe('');
        continue;
      }
      const first = generateMessage(1, record.id, 1, record.messageCount);
      const last = generateMessage(1, record.id, record.messageCount, record.messageCount);
      expect(record.createdAt).toBe(first.createdAt);
      expect(record.updatedAt).toBe(last.createdAt);
      expect(record.preview).toBe(plainExcerpt(last.content));
    }
  });
});

describe('threads', () => {
  const huge = generateThread(1, 10_000, MOCK_CONVERSATION_IDS.huge);

  it('have positions 1…count, alternating roles, unique ids and strictly increasing timestamps', () => {
    expect(huge).toHaveLength(10_000);
    huge.forEach((message, index) => {
      expect(message.position).toBe(index + 1);
      expect(message.role).toBe(index % 2 === 0 ? 'user' : 'assistant');
      expect(message.conversationId).toBe(MOCK_CONVERSATION_IDS.huge);
    });
    expect(new Set(huge.map((message) => message.id)).size).toBe(huge.length);
    for (let i = 1; i < huge.length; i++) {
      expect(Date.parse(huge[i]?.createdAt ?? '') > Date.parse(huge[i - 1]?.createdAt ?? '')).toBe(true);
    }
  });

  it('carry varied, realistic markdown', () => {
    const text = huge
      .slice(0, 1_000)
      .map((message) => message.content)
      .join('\n\n');
    expect(text).toMatch(/^\| .+ \|$/m);
    expect(text).toMatch(/^\| :?-{3}/m);
    expect(text).toMatch(/^\d+\. /m);
    expect(text).toMatch(/^- \[[ x]\] /m);
    expect(text).toMatch(/^ {2}- /m);
    expect(text).toMatch(/^#{2,3} /m);
    expect(text).toMatch(/^> /m);
    expect(text).toMatch(/\]\(https:\/\/example\.(?:com|org)\//);
    expect(text).toMatch(/\[\^1\]: /);
    expect(text).toMatch(/\*\*[^*]+\*\*/);
    expect(text).toMatch(/\p{Script=Greek}{4}/u);
    expect(text).toMatch(/\p{Script=Cyrillic}{4}/u);
    expect(text).toMatch(/[ạảấầẩẫậắằẳẵặẹẻẽếềểễệịọỏốồổỗộớờởỡợụủứừửữựỳỵỷỹ]/u);
    const fenced = new Set([...text.matchAll(/^```(\w+)$/gm)].map((match) => match[1]));
    expect(fenced.size).toBeGreaterThanOrEqual(6);
    for (const language of fenced) expect(CODE_LANGUAGES).toContain(language);
    const lengths = huge.map((message) => message.content.length);
    expect(Math.max(...lengths)).toBeGreaterThan(8_000);
    expect(Math.min(...lengths)).toBeLessThan(120);
  });

  it('fixtures end in a stopped and in a failed reply', () => {
    const stopped = generateThread(1, 6, MOCK_CONVERSATION_IDS.stopped).at(-1);
    const failed = generateThread(1, 8, MOCK_CONVERSATION_IDS.failed).at(-1);
    expect(stopped?.status).toBe('stopped');
    expect(failed).toMatchObject({ status: 'error', error: { code: 'stream_interrupted' } });
  });
});

describe('stream scripts', () => {
  it.each([
    ['send', sendMessageStream, STREAM_REPLY_TEXT.send],
    ['regenerate', regenerateMessageStream, STREAM_REPLY_TEXT.regenerate],
  ] as const)('%s: deltas are token-sized, ordered, and rebuild the reply', (kind, script, text) => {
    const types = script.populated.map((event) => event.type);
    const head = kind === 'send' ? ['message.accepted', 'message.created'] : ['message.created'];
    expect(types.slice(0, head.length)).toEqual(head);
    expect(types.at(-1)).toBe('message.completed');
    const deltas = script.populated.filter(isDelta);
    expect(deltas.map((delta) => delta.seq)).toEqual(deltas.map((_, index) => index + 1));
    expect(deltas.map((delta) => delta.delta).join('')).toBe(text);
    const completed = script.populated.at(-1);
    expect(completed?.type === 'message.completed' && completed.message.content).toBe(text);
    const average = text.length / deltas.length;
    expect(average).toBeGreaterThan(1.5);
    expect(average).toBeLessThan(6);
    // Placeholders are never split across deltas (each delta is resolved on its own).
    expect(deltas.filter((delta) => delta.delta.includes('{appName}'))).toHaveLength(
      text.split('{appName}').length - 1,
    );

    // The authored reply has every feature the timeline must handle while streaming.
    expect(text).toMatch(/\n\n[^\n]+\n\n/);
    expect(text).toMatch(/^(?:\d+\.|-) /m);
    expect(text).toMatch(/^\| :?-{3}/m);
    expect(text.match(/^```\w+$/gm)).toHaveLength(2);
    expect(text).toMatch(/\]\(https:\/\//);
    expect(text).toMatch(/\[\^\w+\]: /);
  });

  it.each([
    ['send', sendMessageStream],
    ['regenerate', regenerateMessageStream],
  ] as const)('%s: empty has no deltas; errorMidStream ends in an error after a prefix of the deltas', (_, script) => {
    expect(script.empty.some(isDelta)).toBe(false);
    expect(script.empty.at(-1)).toMatchObject({ type: 'message.completed', message: { content: '' } });
    const midDeltas = script.errorMidStream.filter(isDelta);
    expect(midDeltas.length).toBeGreaterThan(10);
    expect(midDeltas).toEqual(script.populated.filter(isDelta).slice(0, midDeltas.length));
    expect(script.errorMidStream.at(-1)).toMatchObject({
      type: 'message.error',
      error: { code: 'stream_interrupted' },
    });
    expect(script.errorBeforeStart.error.retryable).toBe(true);
  });
});

describe('text helpers', () => {
  it('tokenize round-trips any text and never splits a placeholder', () => {
    fc.assert(
      fc.property(
        fc.array(fc.oneof(fc.string({ unit: 'grapheme' }), fc.constant('{appName}'), fc.constant('\n\n```ts\n')), {
          maxLength: 20,
        }),
        (parts) => {
          const text = parts.join('');
          const tokens = tokenize(text);
          expect(tokens.join('')).toBe(text);
          expect(tokens.every((token) => token.length > 0)).toBe(true);
          // Every occurrence lies inside a single token (tokens join back to the text, so none was split).
          const occurrences = (value: string) => value.split('{appName}').length - 1;
          expect(tokens.reduce((sum, token) => sum + occurrences(token), 0)).toBe(occurrences(text));
        },
      ),
    );
  });

  it('plainExcerpt strips markdown and bounds the length', () => {
    expect(plainExcerpt('## Title\n\nSome **bold** [link](https://example.com) text.[^1]\n\n[^1]: note')).toBe(
      'Title Some bold link text.',
    );
    expect(plainExcerpt('```ts\nconst x = 1;\n```\n\nAfter')).toBe('After');
    const long = plainExcerpt('word '.repeat(100), 40);
    expect(long.length).toBeLessThanOrEqual(40);
    expect(long.endsWith('…')).toBe(true);
    expect(plainExcerpt('| A | B |\n| :--- | ---: |\n| 1 | 2 |')).toBe('A B 1 2');
    expect(plainExcerpt('- [x] done\n- [ ] todo\n1. first\n  - nested')).toBe('done todo first nested');
    // Blank lines in between do not hide what follows them.
    expect(plainExcerpt(`Here is my log:${'\n'.repeat(5_000)}end`)).toBe('Here is my log: end');
  });

  it('plainExcerpt runs in linear time on adversarial input (it sees user-typed text in api.worker)', () => {
    const size = 100_000;
    const repeat = (unit: string) => unit.repeat(Math.ceil(size / unit.length));
    const inputs = {
      blankLines: `x${'\n'.repeat(size)}y`,
      spacedBlankLines: `x${repeat(' \n')}y`,
      spaces: `x${' '.repeat(size)}y`,
      indentedRule: `${'\t'.repeat(size)}---`,
      openBrackets: repeat('['),
      linkPrefixes: repeat('[a]('),
      footnotePrefixes: repeat('[^a'),
      pipes: repeat('| '),
      dashes: repeat('- '),
      digits: repeat('1'),
      backticks: repeat('`'),
      unclosedFences: repeat('```\n'),
    };
    for (const [name, input] of Object.entries(inputs)) {
      const started = performance.now();
      plainExcerpt(input);
      // Linear passes take a few ms here; quadratic ones take seconds and the old cubic one, hours.
      expect(performance.now() - started, name).toBeLessThan(250);
    }
  });

  it('plainExcerpt always yields one trimmed line within the length', () => {
    const markdownish = fc.string({
      unit: fc.constantFrom('\n', ' ', '\t', '[', ']', '(', ')', '|', '-', ':', '^', '`', '#', '*', '1', '.', 'x', 'é'),
      maxLength: 400,
    });
    fc.assert(
      fc.property(markdownish, fc.integer({ min: 2, max: 160 }), (text, maxLength) => {
        const excerpt = plainExcerpt(text, maxLength);
        expect(excerpt.length).toBeLessThanOrEqual(maxLength);
        expect(excerpt).toBe(excerpt.trim());
        expect(excerpt).not.toMatch(/\s{2}|\n/);
      }),
    );
  });

  it('titleFromMessage names a conversation only from plain text', () => {
    expect(titleFromMessage('Plan a **picnic** for Saturday')).toBe('Plan a picnic for Saturday');
    expect(titleFromMessage('x '.repeat(100))?.length).toBeLessThanOrEqual(48);
    for (const markupOnly of ['```ts\nconst x = 1;\n```', '---', '***', '   \n\n']) {
      expect(titleFromMessage(markupOnly), markupOnly).toBeUndefined();
    }
  });

  it('placeholders resolve from the brand and leave unknown names alone', () => {
    const values = { appName: brand.app.name };
    expect(resolveText('Use {appName} {other}', values)).toBe(`Use ${brand.app.name} {other}`);
    expect(resolvePlaceholders({ a: ['{appName}'], n: 1, b: null }, values)).toEqual({
      a: [brand.app.name],
      n: 1,
      b: null,
    });
  });

  it('no mock source hardcodes the brand name', () => {
    const sources = import.meta.glob<string>('../../../src/mocks/**/*.ts', {
      query: '?raw',
      import: 'default',
      eager: true,
    });
    expect(Object.keys(sources).length).toBeGreaterThan(8);
    const name = brand.app.name.toLowerCase();
    for (const [file, source] of Object.entries(sources)) expect(source.toLowerCase().includes(name), file).toBe(false);
  });
});
