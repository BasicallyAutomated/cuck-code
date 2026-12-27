/**
 * Masking waits for a share of the model's window (HW §4; the Sample site review: Qwen3.8 27B, a 262,144-token
 * window, had its tool results cleared at 48.7k tokens and then reasoned "from memory", miscounting six machines as
 * five). Below `maskStartTokens` of the call's window every result is sent whole; above it the count-based rules hold
 * as before. Negative control: the same conversation without a window (the code before HW §4) is masked at once.
 */
import { describe, expect, it } from 'vitest';
import type { ModelMessage } from '../ports.ts';
import { contextShapePort } from './index.ts';
import {
  DEFAULT_MASK,
  LARGE_WINDOW_MASK,
  MASK_START_CAP_TOKENS,
  MASK_STUB_PREFIX,
  maskMessages,
  maskStartTokens,
  messageTokens,
  policyForWindow,
} from './mask.ts';

/** `n` rounds of a 16k-character read each (4k tokens), after the opening request. */
function conversation(n: number): ModelMessage[] {
  const messages: ModelMessage[] = [{ role: 'user', content: [{ type: 'text', text: 'deploy the site' }] }];
  for (let index = 0; index < n; index += 1) {
    const id = `call-${String(index)}`;
    messages.push(
      {
        role: 'assistant',
        content: [{ type: 'tool_use', id, name: 'read_file', input: { path: `f${String(index)}` } }],
      },
      {
        role: 'user',
        content: [
          { type: 'tool_result', toolUseId: id, content: `${String(index)}:${'x'.repeat(16_000)}`, isError: false },
        ],
      },
    );
  }
  return messages;
}

const stubbed = (messages: readonly ModelMessage[]): number =>
  messages
    .flatMap((message) => message.content)
    .filter((block) => block.type === 'tool_result' && block.content.startsWith(MASK_STUB_PREFIX)).length;

describe('masking waits for a share of the window', () => {
  it('the threshold is 35% of the window, capped for million-token models', () => {
    expect(maskStartTokens(262_144)).toBe(91_750);
    expect(maskStartTokens(1_000_000)).toBe(MASK_START_CAP_TOKENS);
    expect(maskStartTokens(32_768)).toBe(11_468);
    expect(maskStartTokens(null)).toBe(70_000);
  });

  it('Qwen at the review’s 48.7k tokens keeps every result whole; without a window it was masked (control)', () => {
    const messages = conversation(11);
    // The review's peak: about 48.7k tokens, the system prompt and tools (here 4.7k tokens) included.
    const call = { contextWindowTokens: 262_144, fixedChars: 4_700 * 4 };
    expect(messageTokens(messages, call.fixedChars)).toBeGreaterThan(48_000);
    expect(stubbed(maskMessages(messages, undefined, call))).toBe(0);
    // Negative control: the code before HW §4 (no window) stubs the oldest block of five.
    expect(stubbed(maskMessages(messages))).toBe(5);
  });

  it('past the threshold the count-based rules apply again, and the port reads the window per call', () => {
    const messages = conversation(30);
    expect(messageTokens(messages)).toBeGreaterThan(maskStartTokens(262_144));
    // A 262K window keeps the newest twenty whole and moves in blocks of twenty: 30 results, nothing old enough yet.
    expect(stubbed(maskMessages(messages, undefined, { contextWindowTokens: 262_144 }))).toBe(0);
    expect(stubbed(maskMessages(conversation(50), undefined, { contextWindowTokens: 262_144 }))).toBe(20);
    // A 200K window keeps the default five (blocks of five): the oldest 25 of 30.
    expect(stubbed(maskMessages(messages, undefined, { contextWindowTokens: 200_000 }))).toBe(25);
    const port = contextShapePort({
      contextWindow: (modelId) => (modelId === 'openai/qwen3.8-27b' ? 262_144 : 32_768),
    });
    const small = conversation(11);
    expect(stubbed(port.mask(small, { modelId: 'openai/qwen3.8-27b', fixedChars: 0 }))).toBe(0);
    expect(stubbed(port.mask(small, { modelId: 'other/small', fixedChars: 0 }))).toBe(5);
    // A port with no window source masks by count alone, as before (the stub-free hosts and older callers).
    expect(stubbed(contextShapePort().mask(small, { modelId: 'openai/qwen3.8-27b', fixedChars: 0 }))).toBe(5);
  });
});

/** Which results (by index) `sent` stubs. */
const stubbedAt = (sent: readonly ModelMessage[]): number[] => {
  const at: number[] = [];
  let index = 0;
  for (const message of sent)
    for (const block of message.content) {
      if (block.type !== 'tool_result') continue;
      if (block.content.startsWith(MASK_STUB_PREFIX)) at.push(index);
      index += 1;
    }
  return at;
};

describe('a large window keeps the newest twenty whole (test 5d: the 262K Qwen re-read files cleared 6-20 results back)', () => {
  it('the policy: 256K and up widen to twenty in blocks of twenty; smaller and unknown windows keep five', () => {
    expect(policyForWindow(DEFAULT_MASK, 262_144)).toEqual(LARGE_WINDOW_MASK);
    expect(policyForWindow(DEFAULT_MASK, 1_000_000)).toEqual(LARGE_WINDOW_MASK);
    expect(policyForWindow(DEFAULT_MASK, 200_000)).toEqual(DEFAULT_MASK);
    expect(policyForWindow(DEFAULT_MASK, null)).toEqual(DEFAULT_MASK);
    // A caller's own wider policy is never narrowed.
    expect(policyForWindow({ keepRecent: 30, chunk: 25, minChars: 400 }, 262_144)).toEqual({
      keepRecent: 30,
      chunk: 25,
      minChars: 400,
    });
  });

  it('at 262K a file read 6-20 results back is still whole; the old rule (control) had cleared it', () => {
    const sent = maskMessages(conversation(45), undefined, { contextWindowTokens: 262_144 });
    const cleared = stubbedAt(sent);
    expect(cleared).toEqual(Array.from({ length: 20 }, (_, at) => at)); // results 0-19; 20-44 whole
    for (const back of [6, 10, 15, 20]) expect(cleared).not.toContain(45 - back);
    // Negative control: the five-and-five rule clears everything but the last five.
    const old = stubbedAt(maskMessages(conversation(45), DEFAULT_MASK, { contextWindowTokens: 200_000 }));
    for (const back of [6, 10, 15, 20]) expect(old).toContain(45 - back);
  });

  it('the history changes at most once every twenty results as a 262K turn grows', () => {
    const all = conversation(100);
    let previous: readonly ModelMessage[] | null = null;
    let changes = 0;
    for (let end = 1; end <= all.length; end += 2) {
      const sent = maskMessages(all.slice(0, end), undefined, { contextWindowTokens: 262_144 });
      if (previous !== null && !previous.every((message, at) => JSON.stringify(sent[at]) === JSON.stringify(message)))
        changes += 1;
      previous = sent;
    }
    expect(changes).toBeGreaterThan(0);
    expect(changes).toBeLessThanOrEqual(Math.ceil(100 / LARGE_WINDOW_MASK.chunk));
  });
});
