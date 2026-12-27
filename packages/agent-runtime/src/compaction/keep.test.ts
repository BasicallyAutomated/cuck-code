/**
 * What a compaction keeps, by size (2026-11-30: the newest four turns were kept
 * whole and held ~535k of tool output). Negative controls: a history that fits is sent exactly as before (no cut, no
 * stand-ins), a small result and the newest results stay whole, and nothing older than the cut is kept.
 */
import { describe, expect, it } from 'vitest';
import { historyMessages } from '../loop/history.ts';
import type { ModelMessage } from '../ports.ts';
import type { Step, Turn } from '../types.ts';
import { summaryRequestText } from './index.ts';
import {
  continuedOpening,
  DEFAULT_COMPACTION,
  historyTokens,
  keptMessages,
  openHistory,
  planCompaction,
  type CompactionPolicy,
} from './keep.ts';
import { MASK_STUB_PREFIX, messageTokens } from './mask.ts';

/** A turn of `rounds` rounds, each `calls` reads of `chars` characters, then the final answer. */
function turn(
  id: string,
  rounds: number,
  calls: number,
  chars: number,
  options: { readonly failAt?: string; readonly steerAfter?: number } = {},
): Turn {
  const steps: Step[] = [];
  for (let round = 0; round < rounds; round += 1) {
    const ids = Array.from({ length: calls }, (_, at) => `${id}-r${String(round)}-c${String(at)}`);
    steps.push({
      kind: 'model',
      index: steps.length,
      text: `round ${String(round)} of ${id}`,
      toolCalls: ids.map((callId) => ({ id: callId, name: 'read_file', input: { path: `src/${callId}.ts` } })),
      stopReason: 'tool_use',
      modelId: null,
      tier: null,
    });
    for (const callId of ids)
      steps.push({
        kind: 'tool',
        index: steps.length,
        call: { id: callId, name: 'read_file', input: { path: `src/${callId}.ts` } },
        outcome:
          options.failAt === callId
            ? { ok: false, reason: 'failed', message: 'E'.repeat(chars) }
            : { ok: true, value: { text: `${callId}:${'x'.repeat(chars)}` } },
        decision: 'read',
        durationMs: 1,
      });
  }
  steps.push({
    kind: 'model',
    index: steps.length,
    text: `done with ${id}`,
    toolCalls: [],
    stopReason: 'end_turn',
    modelId: null,
    tier: null,
  });
  return {
    id,
    sessionId: 's',
    status: 'done',
    input: `please do ${id}`,
    steps,
    startedAt: 0,
    endedAt: 1,
    error: null,
    ...(options.steerAfter === undefined
      ? {}
      : { steers: [{ id: 'm1', text: 'also check the docs', afterStep: options.steerAfter }] }),
  };
}

/** Roles alternate from a user message, and every result answers a call sent before it in the kept span. */
function wellFormed(messages: readonly ModelMessage[]): void {
  expect(messages[0]?.role).toBe('user');
  messages.forEach((message, at) => {
    if (at > 0) expect(message.role).not.toBe(messages[at - 1]?.role);
  });
  const calls = new Set<string>();
  for (const message of messages)
    for (const block of message.content) {
      if (block.type === 'tool_use') calls.add(block.id);
      if (block.type === 'tool_result') expect(calls.has(block.toolUseId)).toBe(true);
    }
}

// The owner's history: four turns of 5 rounds × 12 reads of ~2.1k tokens each (~500k), all of it in the newest turns.
const OWNER: readonly Turn[] = ['t1', 't2', 't3', 't4'].map((id) => turn(id, 5, 12, 8_400));

describe('compaction keeps the newest material by size, not by turns', () => {
  it('cuts inside the newest turn: ~500k of tool output in four turns leaves well under 60k sent', () => {
    const before = historyTokens(null, openHistory(OWNER, null));
    expect(before).toBeGreaterThan(450_000);
    const plan = planCompaction(OWNER, DEFAULT_COMPACTION, null);
    // Everything but the newest round of the newest turn is summarised: three whole turns and t4's first four rounds.
    expect(plan.through).toEqual({ turnId: 't4', step: 4 * 13 });
    expect(plan.summarise.map((part) => [part.id, part.steps.length])).toEqual([
      ['t1', 66],
      ['t2', 66],
      ['t3', 66],
      ['t4', 52],
    ]);
    expect(plan.keep.turns.map((kept) => kept.id)).toEqual(['t4']);
    const sent = keptMessages(plan.keep);
    wellFormed(sent);
    const after = messageTokens(sent);
    expect(after).toBeLessThan(DEFAULT_COMPACTION.keepRecentTokens);
    expect(historyTokens(2_000, plan.keep)).toBeLessThan(60_000);
    // The cut turn's later rounds are opened by its request, restated.
    const opening = sent[0]?.content[0];
    expect(opening?.type === 'text' ? opening.text : '').toBe(continuedOpening('please do t4'));
  });

  it('sends long results beyond the newest few as stand-ins that say what ran and how to have it again', () => {
    const plan = planCompaction(OWNER, DEFAULT_COMPACTION, null);
    const results = keptMessages(plan.keep).flatMap((message) =>
      message.content.flatMap((block) => (block.type === 'tool_result' ? [block] : [])),
    );
    expect(results).toHaveLength(12);
    const stubs = results.filter((block) => block.content.startsWith(MASK_STUB_PREFIX));
    // The newest five (masking's keepRecent) are whole; the seven before them are stand-ins.
    expect(stubs).toHaveLength(12 - DEFAULT_COMPACTION.keepWholeResults);
    expect(results.slice(-5).every((block) => !block.content.startsWith(MASK_STUB_PREFIX))).toBe(true);
    expect(stubs[0]?.content).toBe(
      `${MASK_STUB_PREFIX}read_file src/t4-r4-c0.ts · ok · 2.1k tokens · call read_file again to see it]`,
    );
    expect(plan.keep.shrunk).toEqual(new Set(stubs.map((block) => block.toolUseId)));
  });

  it('a failed result in what is kept says it failed; a small one is never a stand-in', () => {
    const failing = [turn('b', 2, 8, 4_000, { failAt: 'b-r1-c0' })];
    const plan = planCompaction(failing, { budgetTokens: 5_000, keepRecentTokens: 12_000, keepWholeResults: 2 }, null);
    expect(plan.through).toEqual({ turnId: 'b', step: 9 });
    const stub = keptMessages(plan.keep)
      .flatMap((message) => message.content)
      .find((block) => block.type === 'tool_result' && block.toolUseId === 'b-r1-c0');
    expect(stub?.type === 'tool_result' ? stub.content : '').toContain('read_file src/b-r1-c0.ts · failed ·');
    const small = [turn('a', 2, 6, 100), turn('b', 2, 6, 100)];
    const tiny = planCompaction(small, { budgetTokens: 10, keepRecentTokens: 300, keepWholeResults: 1 }, null);
    expect(tiny.through).not.toBeNull();
    expect(tiny.keep.shrunk.size).toBe(0);
  });

  it('a history that fits is sent exactly as before: no cut, no stand-ins (the negative control)', () => {
    const small = [turn('a', 2, 2, 400), turn('b', 2, 2, 400)];
    const plan = planCompaction(small, DEFAULT_COMPACTION, null);
    expect(plan.through).toBeNull();
    expect(plan.summarise).toEqual([]);
    expect(keptMessages(plan.keep)).toEqual(historyMessages(small));
  });

  it('a later turn re-sends the kept span byte for byte, and a later compaction continues from inside the turn', () => {
    const plan = planCompaction(OWNER, DEFAULT_COMPACTION, null);
    const mark = plan.through ?? { turnId: '' };
    const kept = JSON.stringify(keptMessages(plan.keep));
    // The next turn: the same summary in force, its stand-ins journalled with it.
    const next = [...OWNER, turn('t5', 1, 1, 400)];
    const again = planCompaction(next, DEFAULT_COMPACTION, mark, plan.keep.shrunk, 2_000);
    expect(again.through).toBeNull();
    const resent = keptMessages(again.keep);
    expect(JSON.stringify(resent.slice(0, keptMessages(plan.keep).length))).toBe(kept);
    // Forced (a person's /compact): what follows the mark is summarised as the turn's continuation, never again from
    // its start, and its request is not asked twice.
    const forced = planCompaction(
      next,
      { ...DEFAULT_COMPACTION, budgetTokens: 0, keepRecentTokens: 100 },
      mark,
      plan.keep.shrunk,
      2_000,
    );
    expect(forced.summarise[0]?.id).toBe('t4');
    expect(forced.summarise[0]?.input).toBe('');
    expect(forced.summarise[0]?.steps[0]?.kind).toBe('model');
    expect(summaryRequestText('EARLIER', forced.summarise)).toContain('(The work on the request above continues.)');
    expect(summaryRequestText('EARLIER', forced.summarise)).not.toContain('Person: please do t4');
  });

  it('never splits a call from its result, and a message the person sent stays where it landed', () => {
    const steered = [turn('a', 3, 3, 4_000), turn('b', 6, 3, 4_000, { steerAfter: 4 * 4 })];
    const policy: CompactionPolicy = { budgetTokens: 1_000, keepRecentTokens: 9_000, keepWholeResults: 3 };
    const plan = planCompaction(steered, policy, null);
    expect(plan.through?.turnId).toBe('b');
    expect((plan.through?.step ?? 0) % 4).toBe(0); // a model step: each round is one model step and three results
    const sent = keptMessages(plan.keep);
    wellFormed(sent);
    const said = JSON.stringify(sent);
    expect(said.includes('also check the docs')).toBe((plan.through?.step ?? 0) <= 16);
  });
});
