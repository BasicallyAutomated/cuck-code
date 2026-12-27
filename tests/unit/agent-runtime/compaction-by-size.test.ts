/**
 * The proof for compaction by size (2026-11-30). A
 * session's four finished turns hold ~500k tokens of tool output (an agent that read 240 files, the turns' own long
 * runs kept them under the window while they ran); the next turn compacts (automatically, or a person's /compact
 * first) and must send well under 60k, report the history it really sends, keep the system prompt byte for byte, and
 * leave the agent able to read a result it was sent as a stand-in again.
 *
 * Negative control: on the turn-count compaction (the newest four turns kept whole) these fail. With four turns there
 * is nothing older to summarise, so the fifth turn sends all ~500k and `/compact` has nothing to do.
 */
import { describe, expect, it } from 'vitest';
import {
  CODE_PROFILE,
  ceilingFor,
  createRuntime,
  memoryJournal,
  SUMMARY_SYSTEM,
  type ModelEvent,
  type ModelMessage,
  type ModelRequest,
  type Step,
  type SurfaceProfile,
  type Turn,
} from '@cuckcode/agent-runtime';
import { defineTool, defineToolSet } from '@cuckcode/agent-runtime/tools';
import { done, fakePorts, scriptedModel } from '@cuckcode/agent-runtime/testing';
import { jsonSchemaOf, person, strings } from './support.ts';

const PROFILE: SurfaceProfile = { ...CODE_PROFILE, toolFolders: ['local'], maxStepsPerTurn: 20 };
/** A read (`read_doc`, re-readable by its name) answers ~2.1k tokens: 4 turns × 5 rounds × 12 reads is ~500k. */
const FILE_CHARS = 8_400;
const TURNS = 4;
const ROUNDS = 5;
const READS = 12;

const contentOf = (path: string): string => `${path}\n${'x'.repeat(FILE_CHARS)}`;
const text = (value: string): ModelEvent => ({ type: 'text.delta', text: value });
const read = (id: string, path: string): ModelEvent => ({ type: 'tool_use', id, name: 'read_doc', input: { path } });

/** What a call is sent, four characters a token (the runtime's estimate). */
function tokensOf(messages: readonly ModelMessage[]): number {
  let chars = 0;
  for (const message of messages)
    for (const block of message.content) {
      if (block.type === 'text') chars += block.text.length;
      else if (block.type === 'tool_result') chars += block.content.length;
      else if (block.type === 'tool_use') chars += block.name.length + JSON.stringify(block.input ?? {}).length;
      else chars += block.data.length;
    }
  return Math.ceil(chars / 4);
}

/** The path of a read the call was sent as a stand-in ("call read_doc again to see it"), or null. */
function standInPath(messages: readonly ModelMessage[]): string | null {
  for (const message of messages)
    for (const block of message.content)
      if (block.type === 'tool_result' && block.content.includes('call read_doc again')) {
        const match = /read_doc (\S+) ·/.exec(block.content);
        if (match?.[1] !== undefined) return match[1];
      }
  return null;
}

/** A finished turn of the agent reading files: `ROUNDS` rounds of `READS` reads, then its answer. */
function readingTurn(sessionId: string, index: number): Turn {
  const steps: Step[] = [];
  for (let round = 0; round < ROUNDS; round += 1) {
    const calls = Array.from({ length: READS }, (_, call) => ({
      id: `t${String(index)}r${String(round)}c${String(call)}`,
      name: 'read_doc',
      input: { path: `src/t${String(index)}/r${String(round)}/f${String(call)}.ts` },
    }));
    steps.push({
      kind: 'model',
      index: steps.length,
      text: `Reading batch ${String(round)}.`,
      toolCalls: calls,
      stopReason: 'tool_use',
      modelId: null,
      tier: null,
    });
    for (const call of calls) {
      const { path } = call.input;
      steps.push({
        kind: 'tool',
        index: steps.length,
        call,
        outcome: { ok: true, value: { path, text: contentOf(path) } },
        decision: 'read',
        durationMs: 1,
      });
    }
  }
  steps.push({
    kind: 'model',
    index: steps.length,
    text: 'Read them all.',
    toolCalls: [],
    stopReason: 'end_turn',
    modelId: null,
    tier: null,
  });
  return {
    id: `turn-${String(index)}`,
    sessionId,
    status: 'done',
    input: `read part ${String(index)} of the project`,
    steps,
    startedAt: index,
    endedAt: index,
    error: null,
  };
}

/** The runtime, and an agent that (on the proof turn) reads again what it was sent as a stand-in. */
function setup() {
  const reads: string[] = [];
  const proof: ModelRequest[] = [];
  let round = 0;
  let again: string | null = null;
  const respond = (request: ModelRequest): readonly ModelEvent[] => {
    if (request.system.startsWith(SUMMARY_SYSTEM))
      return [text('SUMMARY: four turns of reading the project, 240 files, nothing changed.'), done('end_turn')];
    // The loop goes on adding to the array it sent: what this call was sent is a copy taken now.
    proof.push({ ...request, messages: [...request.messages] });
    if (round === 0) {
      round += 1;
      again = standInPath(request.messages);
      if (again !== null) return [read('again', again), done('tool_use')];
    }
    round = 0;
    return [text('Checked it again.'), done('end_turn')];
  };
  const model = scriptedModel(Array.from({ length: 16 }, () => respond));
  const ports = fakePorts({ model });
  const files = defineToolSet('local', () => [
    defineTool({
      name: 'read_doc',
      description: 'Reads a file.',
      input: strings('path'),
      inputJsonSchema: { type: 'object' },
      readOnly: true,
      effect: 'edit',
      tier: 1,
      target: (input) => input.path,
      execute: (_context, input) => {
        reads.push(input.path);
        return Promise.resolve({ ok: true, value: { path: input.path, text: contentOf(input.path) } });
      },
    }),
  ]);
  const journal = memoryJournal();
  const runtime = createRuntime(ports, PROFILE, {
    jsonSchemaOf,
    extraToolSets: [files],
    journal,
    system: () => 'FIXED INSTRUCTIONS',
  });
  const readFourTurns = async () => {
    const session = await runtime.createSession({
      projectId: 'p',
      title: 't',
      mode: 'ask',
      ceiling: ceilingFor({ has: () => false }),
    });
    for (let index = 0; index < TURNS; index += 1) await ports.sessions.saveTurn(readingTurn(session.id, index));
    return session;
  };
  return { runtime, journal, model, reads, proof, readFourTurns, again: () => again };
}

const compactions = (journal: ReturnType<typeof memoryJournal>) =>
  journal.entries.flatMap((entry) => (entry.record.kind === 'compaction' ? [entry.record] : []));

describe('compaction by size: a long agent chat really shrinks', () => {
  it('automatic: ~500k of tool output in the newest four turns is sent as well under 60k, and honestly reported', async () => {
    const { runtime, journal, model, reads, proof, readFourTurns, again } = setup();
    const session = await readFourTurns();
    await runtime.runTurn(session.id, 'check one file again', person(), new AbortController().signal);
    const [first, second] = proof;
    // What the proof turn's first call is sent: the summary, the newest material, its own message.
    expect(tokensOf(first?.messages ?? [])).toBeLessThan(60_000);
    const sentHistory = tokensOf(first?.messages.slice(0, -1) ?? []);
    const [record] = compactions(journal);
    expect(compactions(journal)).toHaveLength(1);
    // The divider's numbers are the history really sent: before ~500k, after what the call above carried.
    expect(record?.tokensBefore).toBeGreaterThan(450_000);
    expect(record?.tokensAfter).toBeLessThan(60_000);
    expect(Math.abs((record?.tokensAfter ?? 0) - sentHistory)).toBeLessThanOrEqual(2);
    const opening = first?.messages[0]?.content[0];
    expect(opening?.type === 'text' ? opening.text : '').toContain('SUMMARY: four turns of reading');
    // The system prompt never moved (the vendor's prompt cache keeps hitting).
    const systems = model.requests.filter((request) => !request.system.startsWith(SUMMARY_SYSTEM));
    expect(new Set(systems.map((request) => request.system)).size).toBe(1);

    // The agent read a stand-in's file again and was sent it whole.
    const path = again();
    expect(path).not.toBeNull();
    expect(reads).toEqual([path]); // the four turns were saved, not run: the one read is the agent reading it again
    const answered = second?.messages.at(-1)?.content.find((block) => block.type === 'tool_result');
    expect(answered?.type === 'tool_result' ? answered.content : '').toContain(JSON.stringify(contentOf(path ?? '')));

    // The next turn re-sends the summary and the kept span byte for byte (a stable prefix) and does not compact again.
    await runtime.runTurn(session.id, 'thanks', person(), new AbortController().signal);
    const next = proof.at(-1);
    const prefix = (first?.messages.length ?? 1) - 1;
    expect(JSON.stringify(next?.messages.slice(0, prefix))).toBe(JSON.stringify(first?.messages.slice(0, prefix)));
    expect(compactions(journal)).toHaveLength(1);
  });

  it('manual /compact: the same cut, and what it reports is what the next turn sends', async () => {
    const { runtime, journal, proof, readFourTurns } = setup();
    const session = await readFourTurns();
    const done = await runtime.compact(session.id, null, new AbortController().signal);
    expect(done?.tokensBefore).toBeGreaterThan(450_000);
    expect(done?.tokensAfter).toBeLessThan(60_000);
    expect(compactions(journal)[0]?.trigger).toBe('manual');
    await runtime.runTurn(session.id, 'check one file again', person(), new AbortController().signal);
    const [sent] = proof;
    expect(tokensOf(sent?.messages ?? [])).toBeLessThan(60_000);
    expect(Math.abs((done?.tokensAfter ?? 0) - tokensOf(sent?.messages.slice(0, -1) ?? []))).toBeLessThanOrEqual(2);
    // The turn did not compact again: the manual summary stands.
    expect(compactions(journal)).toHaveLength(1);
  });
});
