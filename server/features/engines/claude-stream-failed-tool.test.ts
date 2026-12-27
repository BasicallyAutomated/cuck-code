import { describe, expect, it } from 'vitest';
import { ClaudeStreamParser } from './claude-stream.ts';

const session = 'aa8e29ad-337c-4a95-b282-687d8bd7f01d';
const call = {
  type: 'assistant',
  message: {
    role: 'assistant',
    content: [{ type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'grep x f' } }],
  },
  session_id: session,
};
const failed = (content: unknown) => ({
  type: 'user',
  message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', is_error: true, content }] },
  session_id: session,
});
const run = (lines: readonly object[]) => {
  const parser = new ClaudeStreamParser((words) => words);
  return lines.flatMap((line) => parser.parse(JSON.stringify(line)));
};

describe('a failed tool call with no text', () => {
  it('says which tool failed instead of showing a bare error', () => {
    const tool = run([call, failed('')])
      .filter((event) => event.type === 'tool')
      .at(-1);
    expect(tool).toMatchObject({ ok: false });
    expect((tool as { detail?: string }).detail).toMatch(/Bash/);
    expect((tool as { detail?: string }).detail).toMatch(/failed/);
  });
  it('keeps the real text when there is some', () => {
    const tool = run([call, failed('exit 2: nope')])
      .filter((event) => event.type === 'tool')
      .at(-1);
    expect((tool as { detail?: string }).detail).toBe('exit 2: nope');
  });
});
