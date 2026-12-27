/**
 * The context layers for long turns (2026-11-26: "build it now"): old results are stubbed and the model's own
 * calls never are (./mask.ts: it copied a stubbed call's input as content), and a turn that still outgrows
 * TURN_COMPACT_SHARE of its window has its older rounds summarised into its opening (./turn.ts,
 * ../quality/loop-seams.ts › compactTurnRound).
 *
 * Negative controls: results past the boundary are stubbed while every call keeps its input; under the line, with
 * too few rounds, or with the switch off, nothing is summarised and the messages are left exactly as they were.
 */
import { describe, expect, it } from 'vitest';
import type { ModelContent, ModelMessage, ModelPort } from '../ports.ts';
import type { QualityHooks } from '../quality/ports.ts';
import type { QualitySwitches } from '../quality/switches.ts';
import { compactTurnRound } from '../quality/loop-seams.ts';
import type { AgentSession } from '../types.ts';
import { contextShapePort } from './index.ts';
import { DEFAULT_MASK, MASK_STUB_PREFIX, maskMessages } from './mask.ts';
import { messageTokens } from './mask.ts';
import {
  TURN_COMPACT_SHARE,
  TURN_SUMMARY_PREFIX,
  tokenRatio,
  turnCompactCut,
  turnNeedsCompaction,
  withTurnSummary,
} from './turn.ts';

const FILE = 'const x = 1;\n'.repeat(400);

/** One round: the agent writes a file (or reads one) and the result answers it. */
function round(index: number, options: { write?: boolean; failed?: boolean; small?: boolean } = {}): ModelMessage[] {
  const id = `call-${String(index)}`;
  const name = options.write === false ? 'read_file' : 'write_file';
  const input =
    name === 'write_file'
      ? { path: `src/file${String(index)}.js`, content: options.small === true ? 'x' : FILE }
      : { path: `src/file${String(index)}.js` };
  const assistant: ModelMessage = {
    role: 'assistant',
    content: [
      { type: 'text', text: `step ${String(index)}` },
      { type: 'tool_use', id, name, input },
    ],
  };
  const result: ModelContent = {
    type: 'tool_result',
    toolUseId: id,
    content: options.failed === true ? JSON.stringify({ ok: false, error: 'no' }) : 'written',
    isError: options.failed === true,
  };
  return [assistant, { role: 'user', content: [result] }];
}

function turn(rounds: number, special: Readonly<Record<number, Parameters<typeof round>[1]>> = {}): ModelMessage[] {
  const messages: ModelMessage[] = [{ role: 'user', content: [{ type: 'text', text: 'build the game' }] }];
  for (let at = 0; at < rounds; at += 1) messages.push(...round(at, special[at]));
  return messages;
}

const inputOf = (messages: readonly ModelMessage[], id: string): unknown => {
  for (const message of messages)
    for (const block of message.content) if (block.type === 'tool_use' && block.id === id) return block.input;
  return undefined;
};

describe('the model’s own calls', () => {
  it('are sent exactly as it wrote them, however old and however big (only results are stubbed)', () => {
    // Each result big enough to be masked, so masking is really on here.
    const messages = turn(20).map((message) => ({
      ...message,
      content: message.content.map((block) =>
        block.type === 'tool_result' ? { ...block, content: 'r'.repeat(2_000) } : block,
      ),
    }));
    const out = maskMessages(messages, DEFAULT_MASK);
    // The results past the boundary ARE stubbed (masking is on), and no call's input changed.
    const stubbedResults = out
      .flatMap((message) => message.content)
      .filter((block) => block.type === 'tool_result' && block.content.startsWith(MASK_STUB_PREFIX));
    expect(stubbedResults.length).toBeGreaterThan(0);
    for (let at = 0; at < 20; at += 1)
      expect((inputOf(out, `call-${String(at)}`) as { content: string }).content).toBe(FILE);
    expect(JSON.stringify(out)).not.toContain("of this call's input");
  });
});

describe('the in-turn summary', () => {
  it('cuts at the first of the newest rounds and keeps the roles alternating', () => {
    const messages = turn(12);
    const cut = turnCompactCut(messages, 0, 8);
    expect(cut).not.toBeNull();
    expect(messages[cut ?? 0]?.role).toBe('assistant');
    const out = withTurnSummary(messages, 0, cut ?? 0, 'where it stands');
    expect(out.filter((message) => message.role === 'assistant')).toHaveLength(8);
    out.forEach((message, at) => {
      expect(message.role).toBe(at % 2 === 0 ? 'user' : 'assistant');
    });
    // A second summary replaces the first in the opening.
    const again = withTurnSummary(out, 0, turnCompactCut(out, 0, 4) ?? 0, 'later');
    const texts = again[0]?.content.filter((part) => part.type === 'text' && part.text.startsWith(TURN_SUMMARY_PREFIX));
    expect(texts).toHaveLength(1);
    expect(turnCompactCut(turn(8), 0, 8)).toBeNull();
  });
});

const session = { id: 's1', ledger: { kind: 'session', projectId: 'p', sessionId: 's1' } } as unknown as AgentSession;
const switches = { masking: true } as unknown as QualitySwitches;
const call = { modelId: 'm', fixedChars: 0 };

function summariser(): { port: Pick<{ model: ModelPort }, 'model'>; asked: string[] } {
  const asked: string[] = [];
  const model: ModelPort = {
    // eslint-disable-next-line @typescript-eslint/require-await -- a stand-in that answers at once
    async *stream(request) {
      asked.push(request.tier?.reason ?? '');
      yield { type: 'text.delta', text: '1. Goal: build the game.\n6. Next step: write the HUD.' };
      yield {
        type: 'done',
        stopReason: 'end_turn',
        modelId: 'm',
        tier: 'fast',
        usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 },
        hops: [],
      };
    },
  };
  return { port: { model }, asked };
}

const hooksWithWindow = (tokens: number): QualityHooks =>
  ({ context: contextShapePort({ contextWindow: () => tokens }) }) as unknown as QualityHooks;

describe('compacting a turn in the loop’s seam', () => {
  it('summarises the older rounds into the opening once a call passes the line', async () => {
    const messages = turn(20);
    const before = messages.length;
    const { port, asked } = summariser();
    let announced = 0;
    // A small window: even masked, twenty rounds pass 70% of 4,000 tokens.
    const done = await compactTurnRound(
      hooksWithWindow(4_000),
      switches,
      port,
      session,
      messages,
      0,
      call,
      new AbortController().signal,
      () => (announced += 1),
    );
    expect(done).toBe(true);
    expect(announced).toBe(1);
    expect(asked).toEqual(['compaction summary']);
    expect(messages.length).toBeLessThan(before);
    expect(messages.filter((message) => message.role === 'assistant')).toHaveLength(8);
    const opening = messages[0]?.content.map((part) => (part.type === 'text' ? part.text : '')).join('\n') ?? '';
    expect(opening).toContain('build the game');
    expect(opening).toContain('Next step: write the HUD');
  });

  it('leaves the turn alone under the line, with too few rounds, or with the switch off', async () => {
    const signal = new AbortController().signal;
    for (const [hooks, messages, on] of [
      [hooksWithWindow(10_000_000), turn(20), true],
      [hooksWithWindow(4_000), turn(6), true],
      [hooksWithWindow(4_000), turn(20), false],
    ] as const) {
      const copy = [...messages];
      const { port, asked } = summariser();
      let announced = 0;
      const done = await compactTurnRound(
        hooks,
        { masking: on } as unknown as QualitySwitches,
        port,
        session,
        copy,
        0,
        call,
        signal,
        () => (announced += 1),
      );
      expect(done).toBe(false);
      expect(announced).toBe(0);
      expect(copy).toEqual(messages);
      expect(asked).toEqual([]);
    }
  });
});

describe('when a turn compacts is judged in real tokens (test 5d: Qwen counted ~1.35 tokens per estimated one)', () => {
  it('the ratio is the whole prompt the vendor counted over the estimate, never under 1 or over 3', () => {
    const usage = (fresh: number, read: number, write = 0) => ({
      inputTokens: fresh,
      outputTokens: 900,
      cacheReadTokens: read,
      cacheWriteTokens: write,
    });
    // The 5d call: estimated 183.5k, counted ~248k (most of it read from the cache).
    expect(tokenRatio(usage(10_000, 238_000), 183_500)).toBeCloseTo(1.351, 2);
    expect(tokenRatio(usage(1_000, 0, 5_000), 4_000)).toBe(1.5);
    expect(tokenRatio(usage(100, 50), 4_000)).toBe(1); // a tokenizer leaner than the estimate: never later than today
    expect(tokenRatio(usage(50_000, 0), 4_000)).toBe(3);
    expect(tokenRatio(usage(10_000, 0), 500)).toBeNull(); // too small to measure
    expect(tokenRatio(usage(0, 0), 50_000)).toBeNull();
    expect(tokenRatio(null, 50_000)).toBeNull();
  });

  it('a call under the line by the estimate but over it in real tokens compacts; without the ratio (control) not', () => {
    const messages = turn(20);
    const estimate = messageTokens(messages, 0);
    // A window whose 70% line sits between the estimate and the estimate at 1.35.
    const window = Math.ceil((estimate * 1.15) / TURN_COMPACT_SHARE);
    expect(turnNeedsCompaction(messages, 0, window)).toBe(false);
    expect(turnNeedsCompaction(messages, 0, window, 1.35)).toBe(true);
  });

  it('the loop seam compacts with the measured ratio and leaves the same turn alone without it', async () => {
    const signal = new AbortController().signal;
    // The seam masks before it judges, so find a window where the masked turn sits between the two lines.
    let window = 0;
    for (let tokens = 4_000; tokens < 400_000; tokens += 500) {
      const masked = messageTokens(hooksWithWindow(tokens).context.mask(turn(20), call), 0);
      const line = tokens * TURN_COMPACT_SHARE;
      if (masked < line && masked * 1.35 > line) {
        window = tokens;
        break;
      }
    }
    expect(window).toBeGreaterThan(0);
    const run = async (ratio: number | undefined) => {
      const messages = turn(20);
      const { port } = summariser();
      const done = await compactTurnRound(
        hooksWithWindow(window),
        switches,
        port,
        session,
        messages,
        0,
        call,
        signal,
        () => undefined,
        ...(ratio === undefined ? [] : [ratio]),
      );
      return done;
    };
    expect(await run(1.35)).toBe(true);
    expect(await run(undefined)).toBe(false);
  });
});
