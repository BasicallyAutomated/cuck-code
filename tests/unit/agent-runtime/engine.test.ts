/**
 * The engine (A2.2): a turn survives an engine restart from its journal with no step lost and none run twice; a
 * drain pauses at a step boundary and checkpoints; the next engine resumes. Negative controls: without the journal
 * the turn is lost; a journal that drops `tool.started` lets the write run twice.
 */
import { describe, expect, it } from 'vitest';
import {
  CODE_PROFILE,
  CUT_OFF_OUTCOME,
  createRuntime,
  memoryJournal,
  type JournalPort,
  type ModeCeiling,
  type RuntimePorts,
  type SurfaceProfile,
} from '@cuckcode/agent-runtime';
import {
  countingIds,
  done,
  fakePorts,
  manualClock,
  memorySessionStore,
  scriptedModel,
} from '@cuckcode/agent-runtime/testing';
import { fakeCheckpoints, jsonSchemaOf, noteTools, person, settle, type Effects } from './support.ts';

const PROFILE: SurfaceProfile = { ...CODE_PROFILE, toolFolders: ['local'], maxStepsPerTurn: 8 };
const BYPASS: ModeCeiling = { max: 'bypass', reason: 'keys' };

const writeCall = { type: 'tool_use', id: 'call-1', name: 'write_note', input: { path: 'notes/a.md' } } as const;
const SCRIPT = [
  [writeCall, done('tool_use')],
  [{ type: 'text.delta', text: 'Wrote it.' } as const, done('end_turn')],
];

/** Two "processes" sharing one disk: the store and the journal outlive the runtime that dies. */
function disk(journal: JournalPort | null) {
  const clock = manualClock();
  const newId = countingIds('x');
  const sessions = memorySessionStore(newId, clock);
  const engine = (effects: Effects, replies: Parameters<typeof scriptedModel>[0]) => {
    const model = scriptedModel(replies);
    const ports: RuntimePorts = fakePorts({ model, sessions, clock, newId });
    const runtime = createRuntime(ports, PROFILE, {
      jsonSchemaOf,
      extraToolSets: [noteTools(effects)],
      journal,
    });
    return { runtime, model };
  };
  return { sessions, engine };
}

describe('the engine survives a restart (A2.2)', () => {
  it('a write cut off by a crash is reported, never run again; the turn ends once', async () => {
    const journal = memoryJournal();
    const box = disk(journal);
    const effects: Effects = { writes: [], hangNext: true };
    const first = box.engine(effects, SCRIPT);
    const session = await first.runtime.createSession({ projectId: 'p', title: 't', mode: 'bypass', ceiling: BYPASS });
    void first.runtime.runTurn(session.id, 'write the note', person(), new AbortController().signal);
    await settle(() => effects.writes.length > 0);
    expect(effects.writes).toEqual(['notes/a.md']); // it ran, and the engine died inside it

    // The next engine: a fresh model script for what is left (the answer after the tool result).
    const second = box.engine(effects, [SCRIPT[1] ?? []]);
    const turns = await second.runtime.resumeOpenTurns(() => person(), new AbortController().signal);
    expect(turns).toHaveLength(1);
    const turn = turns[0];
    expect(turn?.status).toBe('done');
    expect(effects.writes).toEqual(['notes/a.md']); // not run a second time
    const tools = turn?.steps.filter((step) => step.kind === 'tool') ?? [];
    expect(tools).toHaveLength(1);
    expect(tools[0]?.kind === 'tool' ? tools[0].outcome : null).toEqual(CUT_OFF_OUTCOME);
    expect(turn?.steps.map((step) => step.index)).toEqual([0, 1, 2]);
    // The model was told the call was not re-run.
    const resumed = second.model.requests[0];
    const result = resumed?.messages.at(-1)?.content[0];
    expect(result?.type === 'tool_result' ? result.content : '').toContain('NOT run again');
    expect(journal.entries.filter((entry) => entry.record.kind === 'turn.ended')).toHaveLength(1);
    expect(await second.runtime.resumeOpenTurns(() => person(), new AbortController().signal)).toEqual([]);
  });

  it('a crash after the tool step resumes with the next model call; the finished step is kept as it was', async () => {
    const journal = memoryJournal();
    const box = disk(journal);
    const effects: Effects = { writes: [], hangNext: false };
    const first = box.engine(effects, SCRIPT);
    const session = await first.runtime.createSession({ projectId: 'p', title: 't', mode: 'bypass', ceiling: BYPASS });
    // The 2nd model call never answers: the engine dies while the model is thinking, after the tool step.
    first.model.stream = async function* hang(request) {
      first.model.requests.push(request);
      if (first.model.requests.length === 1) {
        yield* SCRIPT[0] ?? [];
        return;
      }
      await new Promise<never>(() => undefined);
    };
    void first.runtime.runTurn(session.id, 'write the note', person(), new AbortController().signal);
    await settle(() => first.model.requests.length > 1);
    expect(effects.writes).toEqual(['notes/a.md']);
    const second = box.engine(effects, [SCRIPT[1] ?? []]);
    const [turn] = await second.runtime.resumeOpenTurns(() => person(), new AbortController().signal);
    expect(turn?.status).toBe('done');
    expect(effects.writes).toEqual(['notes/a.md']);
    expect(turn?.steps.map((step) => step.kind)).toEqual(['model', 'tool', 'model']);
    const tool = turn?.steps[1];
    expect(tool?.kind === 'tool' && tool.outcome.ok).toBe(true);
  });

  it('negative control: without a journal the cut-off turn is lost (nothing resumes it)', async () => {
    const box = disk(null);
    const effects: Effects = { writes: [], hangNext: true };
    const first = box.engine(effects, SCRIPT);
    const session = await first.runtime.createSession({ projectId: 'p', title: 't', mode: 'bypass', ceiling: BYPASS });
    void first.runtime.runTurn(session.id, 'write the note', person(), new AbortController().signal);
    await settle(() => effects.writes.length > 0);
    const second = box.engine(effects, [SCRIPT[1] ?? []]);
    expect(await second.runtime.resumeOpenTurns(() => person(), new AbortController().signal)).toEqual([]);
    const saved = [...box.sessions.turns.values()];
    expect(saved[0]?.status).toBe('running'); // stuck: the step after the crash never came
  });

  it('negative control: a journal that drops `tool.started` re-runs the write (a doubled step)', async () => {
    const real = memoryJournal();
    const lossy: JournalPort = {
      ...real,
      append: (record, at) =>
        record.kind === 'tool.started' ? Promise.resolve({ seq: 0, at, record }) : real.append(record, at),
    };
    const box = disk(lossy);
    const effects: Effects = { writes: [], hangNext: true };
    const first = box.engine(effects, SCRIPT);
    const session = await first.runtime.createSession({ projectId: 'p', title: 't', mode: 'bypass', ceiling: BYPASS });
    void first.runtime.runTurn(session.id, 'write the note', person(), new AbortController().signal);
    await settle(() => effects.writes.length > 0);
    const second = box.engine(effects, [SCRIPT[1] ?? []]);
    await second.runtime.resumeOpenTurns(() => person(), new AbortController().signal);
    expect(effects.writes).toEqual(['notes/a.md', 'notes/a.md']);
  });
});

describe('draining (A2.2)', () => {
  it('pauses at the next step boundary, checkpoints, and the next engine finishes the turn', async () => {
    const journal = memoryJournal();
    const box = disk(journal);
    const effects: Effects = { writes: [], hangNext: false };
    const checkpoints = fakeCheckpoints();
    const model = scriptedModel(SCRIPT);
    const clock = manualClock();
    let release: () => void = () => undefined;
    let entered = false;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const slowTools = noteTools(effects);
    const ports = fakePorts({ model, sessions: box.sessions, clock, checkpoints });
    const runtime = createRuntime(ports, PROFILE, {
      jsonSchemaOf,
      extraToolSets: [
        {
          folder: 'local',
          create: (context) =>
            slowTools.create(context).map((tool) =>
              tool.name === 'write_note'
                ? {
                    ...tool,
                    async execute(context, input) {
                      entered = true;
                      await gate;
                      return tool.execute(context, input);
                    },
                  }
                : tool,
            ),
        },
      ],
      journal,
    });
    const session = await runtime.createSession({ projectId: 'p', title: 't', mode: 'bypass', ceiling: BYPASS });
    const turn = runtime.runTurn(session.id, 'write the note', person(), new AbortController().signal);
    await settle(() => entered);
    const drained = runtime.drain();
    release();
    await drained;
    const paused = await turn;
    expect(paused.status).toBe('running');
    expect(paused.steps.map((step) => step.kind)).toEqual(['model', 'tool']);
    expect(journal.entries.some((entry) => entry.record.kind === 'turn.paused')).toBe(true);
    expect(checkpoints.made.map((ref) => ref.label)).toContain(`${paused.id}:drain`);
    expect((await box.sessions.getSession(session.id))?.status).toBe('parked');
    await expect(runtime.runTurn(session.id, 'another', person(), new AbortController().signal)).rejects.toThrow(
      /draining/,
    );

    const next = box.engine(effects, [SCRIPT[1] ?? []]);
    const [finished] = await next.runtime.resumeOpenTurns(() => person(), new AbortController().signal);
    expect(finished?.status).toBe('done');
    expect(finished?.steps.map((step) => step.kind)).toEqual(['model', 'tool', 'model']);
    expect(effects.writes).toEqual(['notes/a.md']);
  });
});
