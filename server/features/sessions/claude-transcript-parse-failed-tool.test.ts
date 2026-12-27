import { describe, expect, it } from 'vitest';
import { readTranscript } from './claude-transcript-parse.ts';

const line = (value: object): string => `${JSON.stringify({ cwd: '/work/p', sessionId: 's-1', ...value })}\n`;

describe('a failed tool call with no output in a transcript', () => {
  it('names the tool and says it failed', () => {
    const text =
      line({
        type: 'user',
        uuid: '11111111-1111-4111-8111-111111111111',
        timestamp: '2026-11-20T10:00:00.000Z',
        message: { role: 'user', content: 'go' },
      }) +
      line({
        type: 'assistant',
        uuid: 'a',
        timestamp: '2026-11-20T10:00:01.000Z',
        message: {
          role: 'assistant',
          content: [{ type: 'tool_use', id: 't1', name: 'Grep', input: { pattern: 'x' } }],
        },
      }) +
      line({
        type: 'user',
        uuid: 'b',
        timestamp: '2026-11-20T10:00:02.000Z',
        message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', is_error: true, content: '' }] },
      }) +
      line({
        type: 'assistant',
        uuid: 'c',
        timestamp: '2026-11-20T10:00:03.000Z',
        message: { role: 'assistant', content: [{ type: 'text', text: 'done' }] },
      });
    const read = readTranscript(Buffer.from(text), 0, 'settled', 0);
    const tool = read.turns[0]?.steps.find((step) => step.kind === 'tool');
    const outcome = (tool as { outcome: { ok: boolean; message?: string } }).outcome;
    expect(outcome.ok).toBe(false);
    expect(outcome.message).toMatch(/Grep/);
    expect(outcome.message).toMatch(/failed/);
  });
});
