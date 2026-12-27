/**
 * Masking old tool results (A5.47): the last five stay whole, errors are never masked, and what each call is sent
 * starts with what the previous call was sent, byte for byte, except at the fixed boundary moves (the cache-stability
 * assertion). The negative controls run the same assertions against the two mutants the lane names: a mask that also
 * clears errors, and a sliding mask that rewrites the prefix at every step. Both must be caught.
 */
import { describe, expect, it } from 'vitest';
import type { ModelContent, ModelMessage } from '../ports.ts';
import {
  DEFAULT_MASK,
  isErrorResult,
  isFailureValue,
  maskBoundary,
  maskMessages,
  maskStub,
  MASK_STUB_PREFIX,
  type MaskPolicy,
} from './mask.ts';

type Result = Extract<ModelContent, { type: 'tool_result' }>;
type Mask = (messages: readonly ModelMessage[]) => readonly ModelMessage[];

const BIG = 'x'.repeat(4000);

/** One round as the loop sends it: the assistant's call, then a user message holding its result. */
function round(index: number, result: { content?: string; isError?: boolean; image?: boolean } = {}): ModelMessage[] {
  const id = `call-${String(index)}`;
  const content: ModelContent[] = [
    {
      type: 'tool_result',
      toolUseId: id,
      content: result.content ?? JSON.stringify({ text: `${String(index)}:${BIG}` }),
      isError: result.isError ?? false,
    },
  ];
  if (result.image === true) content.push({ type: 'image', mediaType: 'image/png', data: 'i'.repeat(3000) });
  return [
    {
      role: 'assistant',
      content: [
        { type: 'text', text: `step ${String(index)}` },
        { type: 'tool_use', id, name: 'read_file', input: { path: `src/f${String(index)}.ts`, offset: 1, limit: 120 } },
      ],
    },
    { role: 'user', content },
  ];
}

/** A conversation of `n` results after the opening request (each result 4k characters unless given). */
function conversation(n: number, special: Readonly<Record<number, Parameters<typeof round>[1]>> = {}): ModelMessage[] {
  const messages: ModelMessage[] = [{ role: 'user', content: [{ type: 'text', text: 'fix the bug' }] }];
  for (let index = 0; index < n; index += 1) messages.push(...round(index, special[index]));
  return messages;
}

const results = (messages: readonly ModelMessage[]): Result[] =>
  messages.flatMap((message) => message.content.filter((block): block is Result => block.type === 'tool_result'));
const masked = (block: Result): boolean => block.content.startsWith(MASK_STUB_PREFIX);

/** The last `keep` results are whole in what `mask` sends, for every length up to 40. */
function lastKeptWhole(mask: Mask, keep = DEFAULT_MASK.keepRecent): boolean {
  for (let n = 0; n <= 40; n += 1) {
    const sent = results(mask(conversation(n)));
    if (sent.slice(-keep).some(masked)) return false;
  }
  return true;
}

/** No error result is masked, however old (results 0, 3 and 9 fail three different ways). */
function errorsKept(mask: Mask): boolean {
  const failures = {
    0: { isError: true, content: JSON.stringify({ error: 'failed', message: `trace ${BIG}` }) },
    3: { content: JSON.stringify({ exitCode: 2, stderr: `boom ${BIG}` }) },
    9: { content: JSON.stringify({ status: 'failed', failed: 3, output: BIG }) },
  };
  const sent = results(mask(conversation(30, failures)));
  return [0, 3, 9].every((at) => sent[at] !== undefined && !masked(sent[at]));
}

/**
 * The cache-stability property over a turn growing one result at a time: each call's messages start with the
 * previous call's (deep-equal, message by message, the last one may only gain blocks) except at boundary moves,
 * which come at most once per `chunk` results; and a result, once masked, is sent the same bytes ever after.
 */
function prefixStable(mask: Mask, chunk = DEFAULT_MASK.chunk): { stable: boolean; breaks: number } {
  const all = conversation(60);
  let previous: readonly ModelMessage[] | null = null;
  let breaks = 0;
  const stubs = new Map<string, string>();
  let stable = true;
  for (let end = 1; end <= all.length; end += 2) {
    const sent = mask(all.slice(0, end));
    for (const block of results(sent)) {
      if (!masked(block)) {
        if (stubs.has(block.toolUseId)) stable = false; // un-masked again
        continue;
      }
      const before = stubs.get(block.toolUseId);
      if (before !== undefined && before !== block.content) stable = false;
      stubs.set(block.toolUseId, block.content);
    }
    if (previous !== null) {
      const same = previous.every((message, at) => JSON.stringify(sent[at]) === JSON.stringify(message));
      if (!same) breaks += 1;
    }
    previous = sent;
  }
  const allowed = Math.ceil(60 / chunk);
  return { stable: stable && breaks <= allowed, breaks };
}

/** One round of `size` parallel calls (one assistant message, then one user message with every result). */
function parallelRound(start: number, size: number, name = 'read_file'): ModelMessage[] {
  const ids = Array.from({ length: size }, (_, at) => `call-${String(start + at)}`);
  return [
    {
      role: 'assistant',
      content: ids.map((id, at) => ({ type: 'tool_use', id, name, input: { path: `src/p${String(start + at)}.ts` } })),
    },
    {
      role: 'user',
      content: ids.map((id) => ({ type: 'tool_result', toolUseId: id, content: `${id}:${BIG}`, isError: false })),
    },
  ];
}

/**
 * A turn of rounds of the given sizes, masked call by call: every result must reach the model whole in the call
 * right after its round (the model has never seen it before then). Returns the ids that went out as a stub first.
 */
function unseenStubbed(mask: Mask, sizes: readonly number[]): string[] {
  const messages: ModelMessage[] = [{ role: 'user', content: [{ type: 'text', text: 'read them all' }] }];
  const bad: string[] = [];
  let next = 0;
  for (const size of sizes) {
    messages.push(...parallelRound(next, size));
    next += size;
    const sent = results(mask(messages));
    for (const block of sent.slice(-size)) if (masked(block)) bad.push(block.toolUseId);
  }
  return bad;
}

describe('the boundary', () => {
  it('moves in blocks of `chunk`, always leaving at least `keepRecent` whole', () => {
    expect([0, 4, 5, 9, 10, 11, 14, 15, 23].map((n) => maskBoundary(n))).toEqual([0, 0, 0, 0, 5, 5, 5, 10, 15]);
    for (let n = 0; n < 100; n += 1)
      expect(n - maskBoundary(n)).toBeGreaterThanOrEqual(Math.min(n, DEFAULT_MASK.keepRecent));
  });

  it('leaves the newest round whole however large, and never moves back', () => {
    expect(maskBoundary(10, DEFAULT_MASK, 10)).toBe(0);
    expect(maskBoundary(20, DEFAULT_MASK, 20)).toBe(0);
    expect(maskBoundary(16, DEFAULT_MASK, 8)).toBe(5);
    // Each round adds its own results: results - max(keep, newest) never shrinks, so neither does the boundary.
    let results = 0;
    let previous = 0;
    for (const size of [10, 1, 20, 3, 3, 12, 1, 1, 7]) {
      results += size;
      const boundary = maskBoundary(results, DEFAULT_MASK, size);
      expect(boundary).toBeGreaterThanOrEqual(previous);
      expect(results - boundary).toBeGreaterThanOrEqual(size);
      previous = boundary;
    }
  });
});

describe('maskMessages', () => {
  it('keeps the last five results whole, for every length', () => {
    expect(lastKeptWhole((messages) => maskMessages(messages))).toBe(true);
    const sent = results(maskMessages(conversation(20)));
    expect(sent.filter(masked)).toHaveLength(15);
  });

  it('never masks an error, however old', () => {
    expect(errorsKept((messages) => maskMessages(messages))).toBe(true);
    expect(isErrorResult({ type: 'tool_result', toolUseId: 'a', isError: false, content: '{"exitCode":0}' })).toBe(
      false,
    );
    expect(isErrorResult({ type: 'tool_result', toolUseId: 'a', isError: false, content: 'not json' })).toBe(false);
  });

  it('never masks a result the model has not seen yet: parallel rounds go out whole first', () => {
    const mask: Mask = (messages) => maskMessages(messages);
    // One round of 10 (and of 20) parallel reads: all of them whole on the call right after.
    expect(results(mask(parallelRound(0, 10))).filter(masked)).toHaveLength(0);
    expect(results(mask(parallelRound(0, 20))).filter(masked)).toHaveLength(0);
    // Two rounds of 8: the first round's oldest are masked only once the second round has come.
    expect(unseenStubbed(mask, [8, 8])).toEqual([]);
    const second = results(mask([...parallelRound(0, 8), ...parallelRound(8, 8)]));
    expect(second.slice(-8).some(masked)).toBe(false);
    expect(second.filter(masked).length).toBeGreaterThan(0);
    // A long turn of mixed round sizes: every result is seen whole once.
    expect(unseenStubbed(mask, [10, 1, 20, 3, 3, 12, 1, 1, 7, 15, 2])).toEqual([]);
  });

  it('keeps the prefix byte-stable between boundary moves, and a stub never changes once sent', () => {
    const outcome = prefixStable((messages) => maskMessages(messages));
    expect(outcome.stable).toBe(true);
    expect(outcome.breaks).toBeGreaterThan(0); // it does mask: the property is not vacuous
    expect(outcome.breaks).toBeLessThanOrEqual(Math.ceil(60 / DEFAULT_MASK.chunk));
  });

  it('returns the input itself when nothing is old enough, and never changes the saved messages', () => {
    const few = conversation(7);
    expect(maskMessages(few)).toBe(few);
    const many = conversation(20);
    const before = JSON.stringify(many);
    const sent = maskMessages(many);
    expect(JSON.stringify(many)).toBe(before);
    expect(sent).not.toBe(many);
    // Every call keeps its result block (a vendor needs one per tool_use), only its content is a stub.
    expect(results(sent).map((block) => block.toolUseId)).toEqual(results(many).map((block) => block.toolUseId));
    expect(maskMessages(many)).toEqual(sent);
  });

  it('keeps small results, and drops a masked result’s picture with it', () => {
    const sent = maskMessages(conversation(20, { 1: { content: '{"ok":true}' }, 2: { image: true } }));
    const blocks = results(sent);
    expect(blocks[1]?.content).toBe('{"ok":true}');
    expect(blocks[2]?.content).toContain('1 image');
    expect(sent.flatMap((message) => message.content).filter((block) => block.type === 'image')).toHaveLength(0);
    const kept = maskMessages(conversation(20, { 18: { image: true } }));
    expect(kept.flatMap((message) => message.content).filter((block) => block.type === 'image')).toHaveLength(1);
  });

  it('never masks a command the host stopped (a timed-out run keeps its trace)', () => {
    const timedOut = {
      content: JSON.stringify({
        exitCode: null,
        signal: 'SIGTERM',
        termination: 'timeout',
        stdout: BIG,
        stderr: 'TypeError: boom\n    at lexer.ts:12',
      }),
    };
    const sent = results(maskMessages(conversation(20, { 2: timedOut })));
    expect(masked(sent[2] as Result)).toBe(false);
    expect(sent[2]?.content).toContain('TypeError: boom');
  });

  it('says what the call was and how to see it again', () => {
    const stub = results(maskMessages(conversation(20)))[0]?.content ?? '';
    expect(stub).toBe(`${MASK_STUB_PREFIX}read_file src/f0.ts 1-120 · 1.0k tokens · call read_file again to see it]`);
    expect(maskStub('run_command', { command: 'pnpm test' }, 40_000, 0)).toBe(
      `${MASK_STUB_PREFIX}run_command \`pnpm test\` · 10.0k tokens · it is no longer shown; run it again only if you need it and it is safe to repeat]`,
    );
    // A read that consumes what it reads (a ring buffer from an offset) never promises the output comes back.
    expect(maskStub('read_process_output', { processId: 'p1' }, 4000, 0)).not.toContain('again to see it');
    expect(maskStub('read_process_output', { processId: 'p1' }, 4000, 0)).toContain('no longer shown');
  });
});

describe('what counts as a failure (every shape the tools answer with)', () => {
  const failures: readonly (readonly [string, unknown])[] = [
    ['a shell exit 1', { exitCode: 1, stdout: '', stderr: 'error' }],
    ['a shell exit 2', { exitCode: 2 }],
    ['killed by a signal', { exitCode: null, signal: 'SIGKILL', termination: 'exit' }],
    ['a timed-out command', { exitCode: null, signal: 'SIGTERM', termination: 'timeout' }],
    ['a cancelled command', { exitCode: null, signal: null, termination: 'cancelled' }],
    ['a command stopped at the output limit', { exitCode: null, signal: 'SIGTERM', termination: 'output_limit' }],
    ['an unknown termination', { exitCode: 0, termination: 'exploded' }],
    ['ok: false', { ok: false, message: 'no' }],
    ['passed: false', { passed: false }],
    ['failing tests', { status: 'passed', failed: 3 }],
    ['a failed test run', { status: 'failed' }],
    ['a test run that errored', { status: 'error' }],
    ['a timed-out test run', { status: 'timed_out' }],
    ['a cancelled test run', { status: 'cancelled' }],
    ['a refused install', { status: 'refused', reason: 'not allowed' }],
    ['a check that says fail', { status: 'fail' }],
    ['a killed process', { state: 'killed' }],
    ['a failed job', { state: 'failed' }],
  ];
  const fine: readonly (readonly [string, unknown])[] = [
    ['a shell exit 0', { exitCode: 0, signal: null, termination: 'exit' }],
    ['a running process', { state: 'running' }],
    ['a passed test run', { status: 'passed', failed: 0, passed: 12 }],
    ['ok: true', { ok: true }],
    ['a still-running command (no exit yet, no signal)', { exitCode: null, signal: null, termination: 'exit' }],
    ['a plain read', { text: 'hello' }],
    ['an array', [1, 2]],
    ['a string', 'failed'],
  ];

  it.each(failures)('%s is a failure, and is never masked', (_, value) => {
    expect(isFailureValue(value)).toBe(true);
    expect(isErrorResult({ type: 'tool_result', toolUseId: 'a', isError: false, content: JSON.stringify(value) })).toBe(
      true,
    );
  });

  it.each(fine)('%s is not a failure', (_, value) => {
    expect(isFailureValue(value)).toBe(false);
  });
});

describe('the negative controls: the lane’s mutants are caught', () => {
  /** errors-masked: a mask that treats a failure like any other result. */
  const errorsMasked: Mask = (messages) => {
    const boundary = maskBoundary(results(messages).length);
    let ordinal = 0;
    return messages.map((message) => ({
      role: message.role,
      content: message.content.map((block) => {
        if (block.type !== 'tool_result') return block;
        ordinal += 1;
        return ordinal - 1 < boundary ? { ...block, content: `${MASK_STUB_PREFIX}x]` } : block;
      }),
    }));
  };

  /** prefix-rewritten: a sliding window ("all but the last five", recomputed every step), with a step counter. */
  const sliding: MaskPolicy = { ...DEFAULT_MASK, chunk: 1 };
  const prefixRewritten: Mask = (messages) => maskMessages(messages, sliding);

  /** rounds-cut: the boundary counts results only (the newest round not known), as the lane first shipped it. */
  const roundsCut: Mask = (messages) =>
    maskMessages([...messages, { role: 'assistant', content: [] }]).slice(0, messages.length);

  it('rounds-cut stubs parallel results the model has never seen', () => {
    expect(results(roundsCut(parallelRound(0, 10))).filter(masked)).toHaveLength(5);
    expect(unseenStubbed(roundsCut, [10, 1, 20, 3])).not.toEqual([]);
  });

  it('errors-masked fails the error rule', () => {
    expect(errorsKept(errorsMasked)).toBe(false);
  });

  it('prefix-rewritten fails the cache-stability rule', () => {
    const outcome = prefixStable(prefixRewritten);
    expect(outcome.stable).toBe(false);
    expect(outcome.breaks).toBeGreaterThan(Math.ceil(60 / DEFAULT_MASK.chunk));
  });
});
