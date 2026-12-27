/**
 * Lane CONTEXT's proof (A5.47, docs/architecture/quality-program.md): the context budget through the REAL turn loop.
 *
 *  - Recitation: with `recitation` on, every call after the first ends with the trailer (the task list's current
 *    item, the step budget), and the saved turn is the same as with it off: the trailer is never saved.
 *  - Masking: with `masking` on, a long turn's later calls stub the old results, keep the last five whole, keep the
 *    failing command's trace, and each call starts with the previous call's messages byte for byte except at the
 *    fixed boundary moves. Off: the requests are byte-identical to no bundle at all.
 *  - The summary's file-state section: a compaction under `fileStateSection` ends with the files the summarised
 *    turns touched (from the tool calls), and a later compaction merges into it; without it the summary is the
 *    summariser's text alone, as before.
 *
 * Negative controls: the same assertions over a trailer that is saved into the history, and over a sliding mask,
 * must fail (mask.test.ts holds the errors-masked and prefix-rewritten mutants of the pure function).
 */
import { describe, expect, it } from 'vitest';
import {
  CODE_PROFILE,
  contextShapePort,
  ledgerTouches,
  createRuntime,
  FILE_SECTION_HEADER,
  MASK_STUB_PREFIX,
  memoryJournal,
  recitationText,
  SUMMARY_SYSTEM,
  type ModeCeiling,
  type ModelContent,
  type ModelMessage,
  type SurfaceProfile,
  type Turn,
} from '@cuckcode/agent-runtime';
import {
  QUALITY_ALL_OFF,
  qualityHooks,
  type ContextShapePort,
  type QualitySwitches,
} from '@cuckcode/agent-runtime/quality';
import {
  countingIds,
  done,
  fakePorts,
  manualClock,
  memorySessionStore,
  scriptedModel,
  type ScriptedReply,
} from '@cuckcode/agent-runtime/testing';
import { defineTool, defineToolSet } from '@cuckcode/agent-runtime/tools';
import { prepareTurn, type FileSectionSource } from '../../../packages/agent-runtime/src/loop/prepare.ts';
import { fileSectionText, parseFileSection } from '../../../packages/agent-runtime/src/compaction/index.ts';
import { jsonSchemaOf, person, strings } from '../agent-runtime/support.ts';

const MAX_ROUNDS = 40;
const PROFILE: SurfaceProfile = { ...CODE_PROFILE, toolFolders: ['local', 'todo'], maxStepsPerTurn: MAX_ROUNDS };
const BYPASS: ModeCeiling = { max: 'bypass', reason: 'keys' };
const BIG = 'y'.repeat(3000);

const localTools = defineToolSet('local', () => [
  defineTool({
    name: 'read_big',
    description: 'Reads a big file.',
    input: strings('path'),
    inputJsonSchema: { type: 'object' },
    readOnly: true,
    effect: 'edit',
    tier: 1,
    target: (input) => input.path,
    execute: (_context, input) => Promise.resolve({ ok: true, value: { path: input.path, text: BIG } }),
  }),
  defineTool({
    name: 'run_fail',
    description: 'Runs a failing command.',
    input: strings('command'),
    inputJsonSchema: { type: 'object' },
    readOnly: true,
    effect: 'edit',
    tier: 1,
    target: (input) => input.command,
    execute: () => Promise.resolve({ ok: true, value: { exitCode: 1, stderr: `TypeError at a.ts:3 ${BIG}` } }),
  }),
]);

const todoCall = {
  type: 'tool_use',
  id: 'todo-1',
  name: 'todo_write',
  input: {
    todos: [
      { id: 'a', content: 'reproduce the bug', status: 'completed' },
      { id: 'b', content: 'fix the parser', status: 'in_progress' },
      { id: 'c', content: 'run the tests', status: 'pending' },
    ],
  },
} as const;

/** A long turn: a task list, a failing command, then fourteen big reads, then done. */
function longScript(): ScriptedReply[] {
  const replies: ScriptedReply[] = [
    [{ type: 'text.delta', text: 'Planning.' }, todoCall, done('tool_use')],
    [
      { type: 'text.delta', text: 'Trying the build.' },
      { type: 'tool_use', id: 'fail-1', name: 'run_fail', input: { command: 'pnpm build' } },
      done('tool_use'),
    ],
  ];
  for (let index = 0; index < 14; index += 1)
    replies.push([
      { type: 'text.delta', text: `Reading ${String(index)}.` },
      { type: 'tool_use', id: `read-${String(index)}`, name: 'read_big', input: { path: `src/f${String(index)}.ts` } },
      done('tool_use'),
    ]);
  replies.push([{ type: 'text.delta', text: 'Done.' }, done('end_turn')]);
  return replies;
}

interface Recorded {
  readonly turn: Turn;
  readonly requests: readonly { readonly messages: readonly ModelMessage[] }[];
}

async function record(switches: QualitySwitches | null, context?: ContextShapePort): Promise<Recorded> {
  const clock = manualClock();
  const newId = countingIds('x');
  const sessions = memorySessionStore(newId, clock);
  const scripted = scriptedModel(longScript());
  // What each call was sent, copied AT the call: the loop keeps appending to the array a call may share with it.
  const sent: { readonly messages: readonly ModelMessage[] }[] = [];
  const model: typeof scripted = {
    ...scripted,
    stream(request) {
      sent.push({ messages: structuredClone(request.messages) });
      return scripted.stream(request);
    },
  };
  const quality =
    switches === null
      ? undefined
      : qualityHooks({
          switches: () => Promise.resolve(switches),
          context: context ?? contextShapePort({ recite: { maxRounds: MAX_ROUNDS } }),
        });
  const runtime = createRuntime(fakePorts({ model, sessions, clock, newId }), PROFILE, {
    jsonSchemaOf,
    extraToolSets: [localTools],
    system: () => 'You are the agent.',
    ...(quality === undefined ? {} : { quality }),
  });
  const session = await runtime.createSession({ projectId: 'p', title: 't', mode: 'bypass', ceiling: BYPASS });
  const turn = await runtime.runTurn(session.id, 'fix the parser bug', person(), new AbortController().signal);
  return { turn, requests: sent };
}

const lastText = (messages: readonly ModelMessage[]): string => {
  const block = messages.at(-1)?.content.at(-1);
  return block?.type === 'text' ? block.text : '';
};
const results = (messages: readonly ModelMessage[]) =>
  messages.flatMap((message) =>
    message.content.filter(
      (block): block is Extract<ModelContent, { type: 'tool_result' }> => block.type === 'tool_result',
    ),
  );
const stub = (content: string): boolean => content.startsWith(MASK_STUB_PREFIX);

/** How many times a call's messages did NOT start with the previous call's (byte for byte, per message). */
function prefixBreaks(requests: Recorded['requests']): number {
  let breaks = 0;
  for (let at = 1; at < requests.length; at += 1) {
    const before = requests[at - 1]?.messages ?? [];
    const now = requests[at]?.messages ?? [];
    // The previous call's last message carried its trailer (never saved), so it is left out of the comparison.
    const same = before.slice(0, -1).every((message, index) => JSON.stringify(now[index]) === JSON.stringify(message));
    if (!same) breaks += 1;
  }
  return breaks;
}

const savedSteps = (recorded: Recorded): string => JSON.stringify(recorded.turn);

describe('recitation through the turn loop', () => {
  it('adds the trailer at the end of every call after the first, and never saves it', async () => {
    const off = await record(null);
    const on = await record({ ...QUALITY_ALL_OFF, recitation: true });
    expect(on.turn.status).toBe('done');
    expect(savedSteps(on)).toBe(savedSteps(off));
    // The first call has nothing to recite yet; every later one ends with the trailer.
    expect(lastText(on.requests[0]?.messages ?? [])).toBe('fix the parser bug');
    for (const request of on.requests.slice(1)) {
      const trailer = lastText(request.messages);
      expect(trailer).toContain('[Where the work stands');
      expect(trailer).toContain('Working on: fix the parser');
      expect(trailer).toContain('Task list: 1 of 3 done; next: run the tests');
      expect(trailer).toContain(`of ${String(MAX_ROUNDS)}`);
    }
    expect(lastText(on.requests.at(-1)?.messages ?? [])).toContain('1 failed');
    // Off: the trailer port is never asked.
    expect(JSON.stringify((await record(QUALITY_ALL_OFF)).requests)).toBe(JSON.stringify(off.requests));
  });

  it('the previous turn’s open items are recited as its own, never as the current work (a host source)', async () => {
    const trailerWith = (earlier: Parameters<typeof recitationText>[0]['todos'], rounds: number) =>
      contextShapePort({
        recite: { maxRounds: 10, earlierTodos: () => Promise.resolve(earlier) },
      }).trailer({
        session: { id: 's' } as never,
        steps: Array.from({ length: rounds }, (_, index) => ({
          kind: 'model' as const,
          index,
          text: 'hi',
          toolCalls: [],
          stopReason: 'tool_use' as const,
          modelId: null,
          tier: null,
        })),
        startedAt: 0,
        now: 125_000,
        signal: new AbortController().signal,
      });
    const open = [
      { id: 'w', content: 'write the repro', status: 'completed' as const },
      { id: 'x', content: 'ship it', status: 'in_progress' as const },
    ];
    const text = await trailerWith(open, 1);
    expect(text).toContain('Left open last turn (not necessarily this request): ship it');
    expect(text).not.toContain('Working on');
    expect(text).not.toContain('write the repro');
    expect(text).toContain('This turn: 2 min, model call 2 of 10');
    // The turn's first call: an earlier list alone never makes a trailer (it would pull the model back to old work).
    expect(await trailerWith(open, 0)).toBeNull();
    // A list the previous turn finished is not news.
    const finished = await trailerWith([{ id: 'x', content: 'ship it', status: 'completed' }], 1);
    expect(finished).not.toContain('ship it');
    expect(finished).not.toContain('Task list');
  });
});

describe('masking through the turn loop', () => {
  it('stubs old results, keeps the last five and the failure whole, and keeps the prefix stable', async () => {
    const off = await record(null);
    const on = await record({ ...QUALITY_ALL_OFF, masking: true });
    expect(savedSteps(on)).toBe(savedSteps(off));
    const last = results(on.requests.at(-1)?.messages ?? []);
    expect(last).toHaveLength(16);
    expect(last.slice(-5).every((block) => !stub(block.content))).toBe(true);
    const failure = last.find((block) => block.toolUseId === 'fail-1');
    expect(failure?.content).toContain('TypeError at a.ts:3');
    expect(last.filter((block) => stub(block.content)).length).toBeGreaterThanOrEqual(8);
    expect(last.find((block) => block.toolUseId === 'read-0')?.content).toContain('read_big src/f0.ts');
    // Saved history whole: the off run's last request carries every read in full.
    expect(results(off.requests.at(-1)?.messages ?? []).some((block) => stub(block.content))).toBe(false);
    // Cache stability: 16 results, blocks of 5 past the last 5 → the prefix moved at most twice.
    expect(prefixBreaks(on.requests)).toBeLessThanOrEqual(2);
    expect(prefixBreaks(on.requests)).toBeGreaterThan(0);
    // Off: byte-identical to no bundle.
    expect(JSON.stringify((await record(QUALITY_ALL_OFF)).requests)).toBe(JSON.stringify(off.requests));
  });
});

describe('the negative controls', () => {
  it('a sliding mask (the prefix rewritten every step) breaks the cache-stability assertion', async () => {
    const sliding = contextShapePort({ mask: { keepRecent: 5, chunk: 1, minChars: 800 } });
    const on = await record({ ...QUALITY_ALL_OFF, masking: true }, sliding);
    expect(prefixBreaks(on.requests)).toBeGreaterThan(2);
  });

  it('a mask that also clears errors loses the failure trace', async () => {
    const real = contextShapePort();
    const blind: ContextShapePort = {
      ...real,
      mask: (messages) =>
        real.mask(messages).map((message) => ({
          role: message.role,
          content: message.content.map((block) =>
            block.type === 'tool_result' && block.toolUseId === 'fail-1'
              ? { ...block, content: `${MASK_STUB_PREFIX}run_fail]` }
              : block,
          ),
        })),
    };
    const on = await record({ ...QUALITY_ALL_OFF, masking: true }, blind);
    const failure = results(on.requests.at(-1)?.messages ?? []).find((block) => block.toolUseId === 'fail-1');
    expect(failure?.content).not.toContain('TypeError at a.ts:3');
  });
});

describe('the summary’s file-state section (prepareTurn)', () => {
  /** Saves `count` finished turns, each writing one file and reading another, then prepares a compacting turn. */
  async function compactAfter(fileStateSection: boolean | FileSectionSource | undefined) {
    const clock = manualClock();
    const newId = countingIds('t');
    const sessions = memorySessionStore(newId, clock);
    const summaries = ['FIRST SUMMARY', 'SECOND SUMMARY'];
    const model = scriptedModel(summaries.map((text) => [{ type: 'text.delta', text }, done('end_turn')]));
    const ports = fakePorts({ model, sessions, clock, newId });
    const journal = memoryJournal();
    const session = await sessions.createSession({
      projectId: 'p',
      title: 't',
      profile: 'code',
      mode: 'bypass',
      parentId: null,
      subagent: null,
      ledger: { surface: 'code', projectId: 'p' } as never,
    } as never);
    const save = async (index: number) => {
      const steps: Turn['steps'] = [
        {
          kind: 'model',
          index: 0,
          text: `Edit ${String(index)} because the parser drops tabs.`,
          toolCalls: [],
          stopReason: 'tool_use',
          modelId: null,
          tier: null,
        },
        {
          kind: 'tool',
          index: 1,
          decision: 'mode',
          durationMs: 1,
          call: {
            id: `w${String(index)}`,
            name: index === 0 ? 'write_file' : 'edit_file',
            input: { path: `src/p${String(index)}.ts`, content: 'x'.repeat(2000) },
          },
          outcome: { ok: true, value: { path: `src/p${String(index)}.ts`, created: index === 0 } },
        },
        {
          kind: 'tool',
          index: 2,
          decision: 'mode',
          durationMs: 1,
          call: { id: `r${String(index)}`, name: 'read_file', input: { path: 'src/lexer.ts' } },
          outcome: { ok: true, value: { text: 'z'.repeat(2000) } },
        },
      ] as never;
      await sessions.saveTurn({
        id: `turn-${String(index)}`,
        sessionId: session.id,
        status: 'done',
        input: `turn ${String(index)} ${'q'.repeat(400)}`,
        steps,
        startedAt: index,
        endedAt: index,
        error: null,
      });
    };
    const prepare = () =>
      prepareTurn(
        {
          ports,
          profile: PROFILE,
          tools: [],
          journal,
          compaction: { budgetTokens: 500, keepRecentTokens: 700, keepWholeResults: 5 },
          sections: () => Promise.resolve([]),
          modelId: null,
          ...(fileStateSection === undefined ? {} : { fileStateSection }),
        },
        session,
        new AbortController().signal,
        true,
      );
    for (let index = 0; index < 3; index += 1) await save(index);
    await prepare();
    for (let index = 3; index < 6; index += 1) await save(index);
    await prepare();
    const written = journal.entries.flatMap((entry) =>
      entry.record.kind === 'compaction' ? [entry.record.summary] : [],
    );
    const asked = model.requests.filter((request) => request.system === SUMMARY_SYSTEM);
    return { written, asked };
  }

  it('ends a summary with the files from the tool calls, and merges a later one into it', async () => {
    const { written, asked } = await compactAfter(true);
    expect(written).toHaveLength(2);
    const [first, second] = written;
    expect(first).toContain(`FIRST SUMMARY\n\n${FILE_SECTION_HEADER}`);
    expect(first).toContain('- created "src/p0.ts" — Edit 0 because the parser drops tabs.');
    expect(first).toContain('- examined "src/lexer.ts"');
    // The second compaction keeps p0 as created (merged, never re-summarised) and adds the later edits.
    expect(second).toContain('SECOND SUMMARY');
    expect(second).toContain('- created "src/p0.ts"');
    expect(second).toContain('- modified "src/p3.ts"');
    expect(second?.split(FILE_SECTION_HEADER)).toHaveLength(2);
    // The summariser was given the earlier PROSE only: the file list is never handed to it to rewrite.
    const secondAsk = asked[1]?.messages[0]?.content[0];
    const askText = secondAsk?.type === 'text' ? secondAsk.text : '';
    expect(askText).toContain('FIRST SUMMARY');
    expect(askText).not.toContain(FILE_SECTION_HEADER);
  });

  it('without the flag, a summary is the summariser’s text alone (as before round two)', async () => {
    for (const flag of [undefined, false]) {
      const { written } = await compactAfter(flag);
      expect(written).toEqual(['FIRST SUMMARY', 'SECOND SUMMARY']);
    }
  });

  it('takes the span’s files from the file-state ledger when it has entries (shell moves included)', async () => {
    const ledger: FileSectionSource = {
      ledger: () =>
        Promise.resolve([
          { path: 'src/moved by sed.ts', op: 'modified', why: 'sed -i to rename the token', turnId: 'turn-0' },
          { path: 'src/p0.ts', op: 'created', why: 'the new parser', turnId: 'turn-1' },
          { path: 'src/later.ts', op: 'modified', why: 'not summarised yet', turnId: 'turn-5' },
        ]),
    };
    const { written } = await compactAfter(ledger);
    const [first] = written;
    expect(first).toContain('- modified "src/moved by sed.ts" — sed -i to rename the token');
    expect(first).toContain('- created "src/p0.ts" — the new parser');
    expect(first).not.toContain('src/later.ts'); // a turn still kept whole is not in the summary's list
    expect(first).not.toContain('src/lexer.ts'); // the ledger, not the tool-call walk
    // An empty ledger (HORIZON not recording yet) falls back to the tool calls.
    const empty = await compactAfter({ ledger: () => Promise.resolve([]) });
    expect(empty.written[0]).toContain('- examined "src/lexer.ts"');
    const failing = await compactAfter({ ledger: () => Promise.reject(new Error('down')) });
    expect(failing.written[0]).toContain('- examined "src/lexer.ts"');
  });

  it('reads back paths with spaces and dashes, so a later compaction never drops them', () => {
    const touches = [
      { path: 'docs/My Notes.md', op: 'created' as const, why: 'notes' },
      { path: 'src/a — b.ts', op: 'modified' as const, why: 'why — with a dash' },
      { path: 'src/"quoted".ts', op: 'deleted' as const, why: '' },
    ];
    const text = `PROSE\n\n${fileSectionText(touches) ?? ''}`;
    const parsed = parseFileSection(text);
    expect(parsed.prose).toBe('PROSE');
    expect(parsed.touches).toEqual(touches);
    expect(ledgerTouches([{ path: 'x', op: 'examined', why: 'w', turnId: 'other' }], new Set(['t']))).toEqual([]);
  });
});
