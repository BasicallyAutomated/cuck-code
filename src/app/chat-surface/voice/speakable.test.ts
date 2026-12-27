/** What of a reply is read aloud: the answer after its last tool, without code or Markdown marks, in short pieces. */
import { describe, expect, it } from 'vitest';
import type { Message } from '../../../api/contract/index.ts';
import { speakableMarkdown, speakableReply, speechChunks } from './speakable.ts';

const reply = (parts: Message['parts'], content = ''): Message => ({
  id: 'm1',
  conversationId: 's1',
  role: 'assistant',
  content,
  status: 'complete',
  position: 2,
  createdAt: '2026-12-09T10:00:00.000Z',
  ...(parts === undefined ? {} : { parts }),
});

describe('speakable replies', () => {
  it('reads the words after the last tool call, not the narration before it', () => {
    const message = reply([
      { type: 'text', text: 'Let me run the tests.' },
      { type: 'tool_call', id: 't1', name: 'bash', input: '{}' },
      { type: 'tool_result', toolCallId: 't1', output: 'ok', isError: false },
      { type: 'thinking', text: 'They pass.' },
      { type: 'text', text: '\n\nAll **12** tests pass. See [the log](https://x.test/log).' },
    ]);
    expect(speakableReply(message)).toBe('All 12 tests pass. See the log.');
  });

  it('a plain reply reads its content; code blocks, headings and bullets lose their marks', () => {
    expect(speakableReply(reply(undefined, '## Done\n- fixed `parse()`\n```ts\nconst a = 1;\n```\nThat is all.'))).toBe(
      'Done fixed parse() That is all.',
    );
    expect(speakableMarkdown('> quoted _word_ and ~~gone~~')).toBe('quoted word and gone');
  });

  it('splits long text at sentence ends, and a long sentence at a comma or a space', () => {
    expect(speechChunks('One. Two? Three!')).toEqual(['One.', 'Two?', 'Three!']);
    const long = `${'word '.repeat(60)}end.`;
    const chunks = speechChunks(long, 100);
    expect(chunks.every((chunk) => chunk.length <= 100)).toBe(true);
    expect(chunks.join(' ')).toBe(long.replace(/\s+/g, ' ').trim());
  });
});
