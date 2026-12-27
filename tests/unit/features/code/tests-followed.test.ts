/**
 * The tests a reply updated to follow the person's request are shown under it, one line per file with old → new
 * (2026-12-09; src/app/chat-surface/tests-followed.ts): from each accepted `declare_test_update`, this app's
 * own or a Claude Code run's lent one; a refused declaration shows nothing.
 */
import { describe, expect, it } from 'vitest';
import type { MessagePart } from '../../../../src/api/contract/index.ts';
import { chatSurface } from '../../../../src/copy/en/chatSurface.ts';
import { testsFollowedOf } from '../../../../src/app/chat-surface/tests-followed.ts';

const declared = { paths: ['tests/total.test.ts'], was: 'total(2.5) is 2', now: 'total(2.5) is 3' };
const call = (id: string, name: string, input: unknown): MessagePart => ({
  type: 'tool_call',
  id,
  name,
  input: JSON.stringify(input),
});
const result = (id: string, output: unknown, isError = false): MessagePart => ({
  type: 'tool_result',
  toolCallId: id,
  output: typeof output === 'string' ? output : JSON.stringify(output),
  isError,
});

describe('the tests a reply updated to follow the request', () => {
  it('one line per accepted declaration’s file, from its answer or its input; a refused one shows nothing', () => {
    const parts: MessagePart[] = [
      call('a', 'declare_test_update', { ...declared, request: 'round half up' }),
      result('a', { ...declared, next: 'edit them' }),
      call('b', 'mcp__app__declare_test_update', 'summary'),
      result('b', { paths: ['tests/other.test.ts'], was: 'rejects ""', now: 'accepts ""' }),
      call('c', 'declare_test_update', { ...declared, paths: ['tests/refused.test.ts'] }),
      result('c', 'Those words are not in the person’s own messages', true),
    ];
    expect(testsFollowedOf(parts)).toEqual([
      { file: 'tests/total.test.ts', was: 'total(2.5) is 2', now: 'total(2.5) is 3' },
      { file: 'tests/other.test.ts', was: 'rejects ""', now: 'accepts ""' },
    ]);
    expect(testsFollowedOf(undefined)).toEqual([]);
  });

  it('the line the person reads names the file and old → new', () => {
    expect(chatSurface.message.testsFollowed).toBe('Tests updated to follow your request: {file} — {was} → {now}');
  });
});
