/**
 * A result the same call answered again later is cleared first (2026-11-28; test 5d: the 262K Qwen re-read
 * unchanged files 335 times, so the window held several copies of one file): the older copy becomes a stub that says
 * the newer answer is shown later, the newer stays whole. Only past the boundary and before boundary + keepRecent, so
 * the history still changes only when the boundary moves. Negative control: the code before this keeps both copies.
 */
import { describe, expect, it } from 'vitest';
import type { ModelMessage } from '../ports.ts';
import { LARGE_WINDOW_MASK, MASK_STUB_PREFIX, maskMessages } from './mask.ts';

const WINDOW = { contextWindowTokens: 262_144 };

/** One round per entry: a read_file of `path` (lines `offset`..), answered with 16k characters (or an error). */
function rounds(entries: readonly { path: string; offset?: number; error?: boolean }[]): ModelMessage[] {
  const messages: ModelMessage[] = [{ role: 'user', content: [{ type: 'text', text: 'refactor the game' }] }];
  entries.forEach((entry, index) => {
    const id = `call-${String(index)}`;
    messages.push(
      {
        role: 'assistant',
        content: [{ type: 'tool_use', id, name: 'read_file', input: { path: entry.path, offset: entry.offset ?? 1 } }],
      },
      {
        role: 'user',
        content: [
          {
            type: 'tool_result',
            toolUseId: id,
            content: `${String(index)}:${entry.error === true ? JSON.stringify({ exitCode: 1, stderr: 'x'.repeat(16_000) }) : 'x'.repeat(16_000)}`,
            isError: entry.error === true,
          },
        ],
      },
    );
  });
  return messages;
}

/** The stub (or whole answer) each result is sent as, in order. */
const sentResults = (sent: readonly ModelMessage[]): string[] =>
  sent.flatMap((message) => message.content.flatMap((block) => (block.type === 'tool_result' ? [block.content] : [])));

/** 45 reads of unique files, with the given indexes replaced. */
function plan(overrides: Readonly<Record<number, { path: string; offset?: number; error?: boolean }>>) {
  return Array.from({ length: 45 }, (_, at) => overrides[at] ?? { path: `src/f${String(at)}.js` });
}

describe('a repeated call clears its older answer (45 results at 262K: boundary 20, the window to 40)', () => {
  it('the older read of a file read again inside the window is a stub naming the newer one; the newer stays whole', () => {
    const sent = sentResults(
      maskMessages(rounds(plan({ 25: { path: 'src/a.js' }, 35: { path: 'src/a.js' } })), undefined, WINDOW),
    );
    expect(sent[25]?.startsWith(MASK_STUB_PREFIX)).toBe(true);
    expect(sent[25]).toContain('the same call was made again later');
    expect(sent[35]?.startsWith('35:')).toBe(true);
    // The rest of the kept window is whole, as before.
    expect(sent.slice(20).filter((text) => text.startsWith(MASK_STUB_PREFIX))).toHaveLength(1);
  });

  it('a repeat past the window waits for the boundary to move (the history does not change between moves)', () => {
    const sent = sentResults(
      maskMessages(rounds(plan({ 22: { path: 'src/b.js' }, 42: { path: 'src/b.js' } })), undefined, WINDOW),
    );
    expect(sent[22]?.startsWith('22:')).toBe(true);
    expect(sent[42]?.startsWith('42:')).toBe(true);
  });

  it('a read of other lines of the file, or a failed call, is never cleared as a repeat', () => {
    const otherLines = sentResults(
      maskMessages(
        rounds(plan({ 25: { path: 'src/a.js' }, 35: { path: 'src/a.js', offset: 200 } })),
        undefined,
        WINDOW,
      ),
    );
    expect(otherLines[25]?.startsWith('25:')).toBe(true);
    const failed = sentResults(
      maskMessages(
        rounds(plan({ 25: { path: 'src/a.js', error: true }, 35: { path: 'src/a.js' } })),
        undefined,
        WINDOW,
      ),
    );
    expect(failed[25]?.startsWith('25:')).toBe(true);
  });

  it('as the turn grows, the history still changes at most once every twenty results', () => {
    // Every fifth read repeats the one three before it, so every window holds repeats.
    const entries = Array.from({ length: 100 }, (_, at) => ({
      path: `src/f${String(at % 5 === 0 && at >= 5 ? at - 3 : at)}.js`,
    }));
    const all = rounds(entries);
    let previous: readonly ModelMessage[] | null = null;
    let changes = 0;
    let stubbedRepeat = false;
    for (let end = 1; end <= all.length; end += 2) {
      const sent = maskMessages(all.slice(0, end), undefined, WINDOW);
      if (sentResults(sent).some((text) => text.includes('the same call was made again later'))) stubbedRepeat = true;
      if (previous !== null && !previous.every((message, at) => JSON.stringify(sent[at]) === JSON.stringify(message)))
        changes += 1;
      previous = sent;
    }
    expect(stubbedRepeat).toBe(true);
    expect(changes).toBeLessThanOrEqual(Math.ceil(100 / LARGE_WINDOW_MASK.chunk));
  });
});
