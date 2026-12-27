/**
 * `ReasoningFold` (packages/agent-runtime/src/loop/reasoning.ts): a model call's reasoning deltas grow ONE thinking
 * part, sent coarsely; text closes it with its time; the call's model step is the final word; the next call starts a
 * new part. The end-to-end proof is server/features/sessions/verify-reasoning.test.ts.
 */
import { describe, expect, it } from 'vitest';
import {
  REASONING_ANNOUNCE_CHARS,
  REASONING_ANNOUNCE_MS,
  ReasoningFold,
  reasoningSeams,
  thinkingPartOfStep,
  type Step,
  type ThinkingPart,
  type ThinkingSink,
} from '@cuckcode/agent-runtime';
import { done, scriptedModel } from '@cuckcode/agent-runtime/testing';
import {
  draftTarget,
  REASONING_BREAK,
  streamRound,
  type RoundEvent,
} from '../../../packages/agent-runtime/src/loop/request.ts';

/** A sink over a parts list that records what it announced. */
function sinkOf() {
  const parts: ThinkingPart[] = [];
  const sent: { index: number; part: ThinkingPart }[] = [];
  const sink: ThinkingSink = {
    add(part) {
      parts.push(part);
      sent.push({ index: parts.length - 1, part });
      return parts.length - 1;
    },
    set(index, part, announce) {
      parts[index] = part;
      if (announce) sent.push({ index, part });
    },
  };
  return { parts, sent, sink };
}

const modelStep = (extra: Partial<Extract<Step, { kind: 'model' }>> = {}): Extract<Step, { kind: 'model' }> => ({
  kind: 'model',
  index: 0,
  text: '',
  toolCalls: [],
  stopReason: 'tool_use',
  modelId: null,
  tier: null,
  ...extra,
});

describe('ReasoningFold', () => {
  it('grows one part per call, announcing at line breaks and long tails, never per token', () => {
    const { parts, sent, sink } = sinkOf();
    const fold = new ReasoningFold();
    const words = ['I ', 'will ', 'read ', 'it.\n', 'Then ', 'answer.'];
    words.forEach((word, at) => {
      fold.delta(sink, word, 100 + at * 10);
    });
    expect(parts).toEqual([{ type: 'thinking', text: 'I will read it.\nThen answer.' }]);
    // The first word, then the line break: two sends for six deltas.
    expect(sent.map((entry) => entry.part.text)).toEqual(['I ', 'I will read it.\n']);
    fold.close(sink);
    expect(sent.at(-1)).toEqual({ index: 0, part: { type: 'thinking', text: words.join(''), durationMs: 50 } });
  });

  it('announces a long tail without a line break', () => {
    const { sent, sink } = sinkOf();
    const fold = new ReasoningFold();
    fold.delta(sink, 'a');
    for (let i = 0; i < REASONING_ANNOUNCE_CHARS; i += 1) fold.delta(sink, 'b');
    expect(sent).toHaveLength(2);
    expect(sent[1]?.part.text).toBe(`a${'b'.repeat(REASONING_ANNOUNCE_CHARS)}`);
  });

  it('announces a short tail once a second has passed since the last send (a slow model, no line breaks)', () => {
    const { sent, sink } = sinkOf();
    const fold = new ReasoningFold();
    // Four characters every 400 ms, no line break: 80 characters would take 8 s.
    for (let at = 0; at < 10; at += 1) fold.delta(sink, 'abc ', at * 400);
    // Sent at 0, then at the first delta a second or more after the last send: 1200, 2400, 3600 ms.
    expect(sent.map((entry) => entry.part.text.length)).toEqual([4, 16, 28, 40]);
  });

  it('negative control: without the time rule (the fold before 2026-11-25) it sits still for the whole stretch', () => {
    const { sent, sink } = sinkOf();
    const fold = new ReasoningFold();
    reasoningSeams.announceMs = Number.POSITIVE_INFINITY;
    try {
      for (let at = 0; at < 10; at += 1) fold.delta(sink, 'abc ', at * 400);
    } finally {
      reasoningSeams.announceMs = REASONING_ANNOUNCE_MS;
    }
    expect(sent).toHaveLength(1);
  });

  it('a model step settles the part (its saved text and time win) and the next call starts a new part', () => {
    const { parts, sink } = sinkOf();
    const fold = new ReasoningFold();
    fold.delta(sink, 'first ', 1);
    fold.delta(sink, 'call', 2);
    fold.step(sink, modelStep({ thinking: 'first call', thinkingMs: 7 }));
    fold.delta(sink, 'second', 3);
    fold.step(sink, modelStep({ thinking: 'second', thinkingMs: 0 }));
    expect(parts).toEqual([
      { type: 'thinking', text: 'first call', durationMs: 7 },
      { type: 'thinking', text: 'second', durationMs: 0 },
    ]);
  });

  it('a step with reasoning and nothing streamed adds its part; flush sends an unsent tail', () => {
    const { parts, sent, sink } = sinkOf();
    const fold = new ReasoningFold();
    fold.step(sink, modelStep({ thinking: 'replayed', thinkingMs: 3 }));
    expect(parts).toEqual([{ type: 'thinking', text: 'replayed', durationMs: 3 }]);
    fold.delta(sink, 'cut ');
    fold.delta(sink, 'off');
    fold.flush(sink);
    expect(sent.at(-1)).toEqual({ index: 1, part: { type: 'thinking', text: 'cut off' } });
  });

  it('a step reads back as its part; old steps without reasoning have none', () => {
    expect(thinkingPartOfStep(modelStep({ thinking: 'why', thinkingMs: 12 }))).toEqual({
      type: 'thinking',
      text: 'why',
      durationMs: 12,
    });
    expect(thinkingPartOfStep(modelStep())).toBeNull();
  });
});

describe('one call’s reasoning that resumes after text', () => {
  it('starts the resumed stretch with a blank line, the same in the deltas and the saved text', async () => {
    let now = 0;
    const ports = {
      model: scriptedModel([
        [
          { type: 'thinking.delta', text: 'Think A first part.' },
          { type: 'text.delta', text: 'Partial. ' },
          { type: 'thinking.delta', text: 'Think B ' },
          { type: 'thinking.delta', text: 'second part.' },
          done('end_turn'),
        ],
      ]),
      clock: { now: () => (now += 10), sleep: () => Promise.resolve() },
    };
    const deltas: string[] = [];
    const answer = await streamRound(
      ports,
      {
        ledger: { kind: 'project', projectId: 'p' },
        tier: null,
        modelId: null,
        system: '',
        messages: [],
        tools: [],
        signal: new AbortController().signal,
      },
      (event) => {
        if (event.type === 'thinking.delta') deltas.push(event.text);
      },
    );
    expect(answer.thinking).toBe(`Think A first part.${REASONING_BREAK}Think B second part.`);
    expect(deltas.join('')).toBe(answer.thinking);
    expect(deltas).toEqual(['Think A first part.', `${REASONING_BREAK}Think B `, 'second part.']);
  });
});

const request = {
  ledger: { kind: 'project' as const, projectId: 'p' },
  tier: null,
  modelId: null,
  system: '',
  messages: [],
  tools: [],
  signal: new AbortController().signal,
};

describe('what a round says it is doing (activity)', () => {
  it('waits for the model, goes quiet at its first reasoning, says the call it writes with its target, then quiet', async () => {
    let now = 0;
    const ports = {
      model: scriptedModel([
        [
          { type: 'thinking.delta', text: 'The local model is starting…', waiting: 'model-starting' },
          { type: 'thinking.delta', text: 'Reasoning.' },
          { type: 'tool_use.delta', index: 0, id: 'c1', name: 'write_file', input: '{"pa' },
          { type: 'tool_use.delta', index: 0, id: 'c1', name: 'write_file', input: '{"path":"src/a.ts","con' },
          { type: 'tool_use.delta', index: 0, id: 'c1', name: 'write_file', input: '{"path":"src/a.ts","content":"x' },
          { type: 'tool_use', id: 'c1', name: 'write_file', input: { path: 'src/a.ts', content: 'x' } },
          done('tool_use'),
        ],
      ]),
      clock: { now: () => (now += 10), sleep: () => Promise.resolve() },
    };
    const said: RoundEvent[] = [];
    await streamRound(ports, request, (event) => {
      if (event.type === 'activity') said.push(event);
    });
    expect(said.map((event) => (event.type === 'activity' ? event.activity : null))).toEqual([
      { kind: 'model', at: 10 },
      { kind: 'model', at: 20, note: 'model-starting' },
      null,
      { kind: 'writing_tool', at: 40, tool: 'write_file', target: null },
      { kind: 'writing_tool', at: 50, tool: 'write_file', target: 'src/a.ts' },
      // The third piece says nothing new (the same call, the same target): not sent again.
      null,
    ]);
  });
  it('says where the GPU fleet loads the model, then waits for its first word once it is loaded', async () => {
    let now = 0;
    const ports = {
      model: scriptedModel([
        [
          { type: 'thinking.delta', text: 'Loading…', waiting: 'model-starting', detail: 'qwen4-35b-a3b' },
          {
            type: 'thinking.delta',
            text: 'Loading…',
            waiting: 'model-starting',
            detail: 'qwen4-35b-a3b on node7 (RTX 5090)',
          },
          { type: 'thinking.delta', text: '', waiting: 'model-ready' },
          { type: 'text.delta', text: 'Hello' },
          done('end_turn'),
        ],
      ]),
      clock: { now: () => (now += 10), sleep: () => Promise.resolve() },
    };
    const said: RoundEvent[] = [];
    const answer = await streamRound(ports, request, (event) => {
      if (event.type === 'activity') said.push(event);
    });
    expect(said.map((event) => (event.type === 'activity' ? event.activity : null))).toEqual([
      { kind: 'model', at: 10 },
      { kind: 'model', at: 20, note: 'model-starting', detail: 'qwen4-35b-a3b' },
      { kind: 'model', at: 30, note: 'model-starting', detail: 'qwen4-35b-a3b on node7 (RTX 5090)' },
      { kind: 'model', at: 40 },
      null,
    ]);
    // "Loaded" is no reasoning of the model's.
    expect(answer.thinking).toBe('Loading…Loading…');
  });
});

describe('draftTarget', () => {
  it('reads the first complete target field from arguments cut anywhere', () => {
    expect(draftTarget('{"path":"src/ap')).toBeNull();
    expect(draftTarget('{"path":"src/app.ts","content":"…')).toBe('src/app.ts');
    expect(draftTarget('{"command":"npm install","cwd":".')).toBe('npm install');
    expect(draftTarget('{"command":"echo \\"hi\\""}')).toBe('echo "hi"');
    expect(draftTarget('{"content":"long"}')).toBeNull();
    expect(draftTarget(`{"path":"${'a'.repeat(200)}"}`)?.length).toBe(120);
  });
});
