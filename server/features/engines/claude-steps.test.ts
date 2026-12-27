/**
 * A Claude Code reply booked per model message (spend tripwire research 2026-12-02 § 4.5, test 3): the parser reads
 * each `assistant` line's `message.usage`, counts a message once by its id (its lines repeat it), prices it from the
 * catalogue (1-hour cache writes at 2x input), and the result's cost says what the steps booked, so the ledger writes
 * only the rest. The old parser emitted one cost per result: a long reply landed as one lump at its end.
 */
import { describe, expect, it } from 'vitest';
import type { EngineEvent } from '@cuckcode/agent-runtime';
import { ClaudeStreamParser } from './claude-stream.ts';
import { longReply, OPUS } from './claude-steps.test-support.ts';

const usage = (input: number, output: number, read: number, write: number) => ({
  input_tokens: input,
  output_tokens: output,
  cache_read_input_tokens: read,
  cache_creation_input_tokens: write,
  cache_creation: { ephemeral_5m_input_tokens: 0, ephemeral_1h_input_tokens: write },
});
const line = (id: string, block: Record<string, unknown>, used: Record<string, unknown>): string =>
  JSON.stringify({ type: 'assistant', message: { id, model: OPUS, content: [block], usage: used } });
const parse = (lines: readonly string[]): EngineEvent[] => {
  const parser = new ClaudeStreamParser((text) => text);
  return lines.flatMap((text) => parser.parse(text));
};

describe('a Claude Code reply booked per message', () => {
  it('three messages of two or three lines each book three steps, once each, and the result says what they booked', () => {
    const first = usage(3, 100, 10_000, 2_000);
    const second = usage(1, 50, 12_000, 500);
    const third = usage(2, 400, 12_500, 0);
    const events = parse([
      JSON.stringify({ type: 'system', subtype: 'init', session_id: 'e1', model: OPUS }),
      line('msg_1', { type: 'thinking', thinking: 'plan' }, first),
      line('msg_1', { type: 'tool_use', id: 't1', name: 'Read', input: { file_path: 'a.ts' } }, first),
      JSON.stringify({
        type: 'user',
        message: { content: [{ type: 'tool_result', tool_use_id: 't1', content: 'x' }] },
      }),
      line('msg_2', { type: 'text', text: 'Reading.' }, second),
      line('msg_2', { type: 'tool_use', id: 't2', name: 'Read', input: { file_path: 'b.ts' } }, second),
      line('msg_2', { type: 'tool_use', id: 't3', name: 'Read', input: { file_path: 'c.ts' } }, second),
      line('msg_3', { type: 'text', text: 'Done.' }, third),
      line('msg_3', { type: 'text', text: 'Really.' }, third),
      JSON.stringify({
        type: 'result',
        subtype: 'success',
        num_turns: 3,
        duration_ms: 9000,
        usage: { input_tokens: 6, output_tokens: 550 },
        // Higher than the steps: it also counts what they could not see (a title, a classifier).
        model_usage_since_last_result: { [OPUS]: { costUSD: 0.05 } },
      }),
    ]);
    const steps = events.filter((event) => event.type === 'cost.step');
    expect(
      steps.map((step) => [step.inputTokens, step.outputTokens, step.cacheReadTokens, step.cacheWriteTokens]),
    ).toEqual([
      [3, 100, 10_000, 2_000],
      [1, 50, 12_000, 500],
      [2, 400, 12_500, 0],
    ]);
    // Opus 5.5: $4 in, $20 out, $0.20 cache read, $8 a 1-hour cache write (per million tokens).
    const price = (i: number, o: number, r: number, w: number) => (i * 4 + o * 20 + r * 0.2 + w * 8) / 1e6;
    const priced = [price(3, 100, 10_000, 2_000), price(1, 50, 12_000, 500), price(2, 400, 12_500, 0)];
    for (const [index, step] of steps.entries()) expect(step.costUsd).toBeCloseTo(priced[index] ?? 0, 9);
    const costs = events.filter((event) => event.type === 'cost');
    expect(costs).toHaveLength(1);
    expect(costs[0]?.costUsd).toBeCloseTo(0.05, 9);
    expect(costs[0]?.bookedUsd).toBeCloseTo(
      priced.reduce((sum, usd) => sum + usd, 0),
      9,
    );
  });

  it('a long reply: 120 messages over 340 lines price to $16.2047, the CLI’s own figure, with 1-hour writes', () => {
    const steps = parse(longReply().lines).filter((event) => event.type === 'cost.step');
    expect(steps).toHaveLength(120);
    const sum = (key: 'inputTokens' | 'outputTokens' | 'cacheReadTokens' | 'cacheWriteTokens') =>
      steps.reduce((total, step) => total + step[key], 0);
    expect([sum('inputTokens'), sum('cacheReadTokens'), sum('cacheWriteTokens'), sum('outputTokens')]).toEqual([
      242, 63_311_647, 183_795, 103_551,
    ]);
    expect(steps.reduce((total, step) => total + (step.costUsd ?? 0), 0)).toBeCloseTo(16.2047, 4);
  });

  it('control: lines with no usage (an older CLI) book no step, and the result is booked whole', () => {
    const events = parse(longReply({ usage: false }).lines);
    expect(events.filter((event) => event.type === 'cost.step')).toEqual([]);
    const cost = events.find((event) => event.type === 'cost');
    expect(cost?.bookedUsd).toBeUndefined();
    expect(cost?.costUsd).toBeCloseTo(16.2047, 4);
  });
});

describe('a step prices by its whole message (pricing-edge-cases)', () => {
  const HAIKU = 'claude-haiku-5-5';
  const haikuLine = (id: string, used: Record<string, unknown>): string =>
    JSON.stringify({
      type: 'assistant',
      message: { id, model: HAIKU, content: [{ type: 'text', text: 'x' }], usage: used },
    });

  it('a Haiku 5.5 message over 100,000 prompt tokens: its later line, output only, still pays the long-prompt price', () => {
    // 2,000 fresh + 120,000 read = 122,000 prompt tokens: over the threshold. The second line adds 1,000,000 output.
    const first = { input_tokens: 2_000, output_tokens: 0, cache_read_input_tokens: 120_000 };
    const second = { ...first, output_tokens: 1_000_000 };
    const steps = parse([haikuLine('msg_h', first), haikuLine('msg_h', second)]).filter(
      (event) => event.type === 'cost.step',
    );
    // Long-prompt Haiku 5.5: $0.50 input, $0.05 cache hit, $2.50 output, per million.
    expect(steps.map((step) => step.costUsd)).toEqual([
      expect.closeTo((2_000 * 0.5 + 120_000 * 0.05) / 1e6, 12),
      expect.closeTo(2.5, 12),
    ]);
  });

  it('a message run US-only (usage.inference_geo "us") is 1.1x; "global" is the standard price', () => {
    const used = { input_tokens: 1_000_000, output_tokens: 0 };
    const [us] = parse([line('msg_us', { type: 'text', text: 'x' }, { ...used, inference_geo: 'us' })]).filter(
      (event) => event.type === 'cost.step',
    );
    const [global] = parse([line('msg_g', { type: 'text', text: 'x' }, { ...used, inference_geo: 'global' })]).filter(
      (event) => event.type === 'cost.step',
    );
    expect(global?.costUsd).toBeCloseTo(4, 12);
    expect(us?.costUsd).toBeCloseTo(4.4, 12);
  });
});
