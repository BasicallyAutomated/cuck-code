/**
 * One engine process for the restart proofs (../engine.test.ts): `node engine-child.ts <dir> <start|resume>`.
 *
 * The world lives in `<dir>`: `effects.log` (one line per write that RAN, appended before the tool returns),
 * `sessions.json` (the session store, standing in for the hub's), `journal.db` (the engine's journal, unless
 * `ENGINE_JOURNAL=off`: the negative control keeps it in memory, as an engine with no journal would),
 * `checkpoints.log`, and `result.json` (the turns this process finished or paused, written at the end).
 *
 * The scripted model answers by how many results it has seen, so a fresh process continues the same turn: write
 * notes/a.md, then notes/b.md, then end. `ENGINE_HANG=b` makes the second write hang after it ran (the parent kills
 * the process there); `ENGINE_SLOW_MS` makes each write take that long (the parent sends SIGTERM: a drain).
 */
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  createRuntime,
  memoryJournal,
  type AgentSession,
  type CheckpointPort,
  type ModelEvent,
  type ModelPort,
  type SessionStorePort,
  type Turn,
} from '@cuckcode/agent-runtime';
import { CODE_PROFILE } from '@cuckcode/agent-runtime/profiles';
import { defineTool, defineToolSet, type StandardSchemaV1 } from '@cuckcode/agent-runtime/tools';
import { startEngine } from '../engine.ts';

const [dir = '.', phase = 'start'] = process.argv.slice(2);
const file = (name: string): string => join(dir, name);
let ids = existsSync(file('ids')) ? Number(readFileSync(file('ids'), 'utf8')) : 0;
const newId = (): string => {
  ids += 1;
  writeFileSync(file('ids'), String(ids));
  return `${phase}-${String(ids)}`;
};

const usage = { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 };
const finish = (stopReason: 'end_turn' | 'tool_use'): ModelEvent => ({
  type: 'done',
  stopReason,
  modelId: 'scripted',
  tier: 'standard',
  usage,
  hops: [],
});

const model: ModelPort = {
  async *stream(request) {
    await Promise.resolve();
    const results = request.messages
      .flatMap((message) => message.content)
      .filter((part) => part.type === 'tool_result');
    if (results.length === 0) {
      yield { type: 'tool_use', id: 'call-a', name: 'write_note', input: { path: 'notes/a.md' } };
      yield finish('tool_use');
    } else if (results.length === 1) {
      yield { type: 'tool_use', id: 'call-b', name: 'write_note', input: { path: 'notes/b.md' } };
      yield finish('tool_use');
    } else {
      yield { type: 'text.delta', text: `done after ${String(results.length)} results` };
      yield finish('end_turn');
    }
  },
};

const pathInput: StandardSchemaV1<{ path: string }> = {
  '~standard': {
    version: 1,
    vendor: 'engine-child',
    validate: (value: unknown) =>
      typeof (value as { path?: unknown } | null)?.path === 'string'
        ? { value: value as { path: string } }
        : { issues: [{ message: 'path' }] },
  },
};

const hang = process.env['ENGINE_HANG'] ?? '';
const slowMs = Number(process.env['ENGINE_SLOW_MS'] ?? '0');
const tools = defineToolSet('local', () => [
  defineTool({
    name: 'write_note',
    description: 'Writes a note.',
    input: pathInput,
    inputJsonSchema: { type: 'object' },
    readOnly: false,
    effect: 'edit',
    tier: 1,
    target: (input) => input.path,
    async execute(_context, input) {
      appendFileSync(file('effects.log'), `${input.path}\n`);
      if (hang !== '' && input.path === `notes/${hang}.md`) {
        appendFileSync(file('effects.log'), 'hanging\n');
        await new Promise<never>(() => undefined);
      }
      if (slowMs > 0) await new Promise((resolve) => setTimeout(resolve, slowMs));
      return { ok: true, value: { wrote: input.path } };
    },
  }),
]);

interface Stored {
  sessions: Record<string, AgentSession>;
  turns: Record<string, Turn>;
}
const load = (): Stored =>
  existsSync(file('sessions.json'))
    ? (JSON.parse(readFileSync(file('sessions.json'), 'utf8')) as Stored)
    : { sessions: {}, turns: {} };
const save = (stored: Stored): void => {
  writeFileSync(file('sessions.json'), JSON.stringify(stored));
};

const sessions: SessionStorePort = {
  createSession(draft) {
    const stored = load();
    const id = newId();
    const session: AgentSession = {
      ...draft,
      id,
      status: 'idle',
      ledger: { kind: 'session', projectId: draft.projectId, sessionId: id },
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    stored.sessions[id] = session;
    save(stored);
    return Promise.resolve(session);
  },
  getSession: (id) => Promise.resolve(load().sessions[id] ?? null),
  updateSession(id, patch) {
    const stored = load();
    const current = stored.sessions[id];
    if (current === undefined) return Promise.reject(new Error(`no session ${id}`));
    const next = { ...current, ...patch, updatedAt: Date.now() };
    stored.sessions[id] = next;
    save(stored);
    return Promise.resolve(next);
  },
  listTurns: (sessionId, { limit }) =>
    Promise.resolve(
      Object.values(load().turns)
        .filter((turn) => turn.sessionId === sessionId && turn.status !== 'running')
        .slice(-limit),
    ),
  saveTurn(turn) {
    const stored = load();
    stored.turns[turn.id] = turn;
    save(stored);
    return Promise.resolve();
  },
  listTripwires: () => Promise.resolve([]),
};

const checkpoints: CheckpointPort = {
  create(request) {
    appendFileSync(file('checkpoints.log'), `${request.label}\n`);
    return Promise.resolve({
      checkpointId: `cp-${request.label}`,
      sessionId: request.sessionId,
      label: request.label,
      files: [],
      createdAt: Date.now(),
    });
  },
  restore: () => Promise.resolve({ restored: [], deleted: [] }),
  list: () => Promise.resolve([]),
};

const journalOff = process.env['ENGINE_JOURNAL'] === 'off';
const engine = startEngine({
  journalPath: journalOff ? ':memory:' : file('journal.db'),
  runtime: (journal) =>
    createRuntime(
      {
        model,
        toolHost: null,
        sessions,
        memory: null,
        reviewer: null,
        ledger: null,
        placement: null,
        git: null,
        checkpoints,
        clock: { now: () => Date.now(), sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)) },
        newId,
      },
      CODE_PROFILE,
      {
        jsonSchemaOf: () => ({ type: 'object' }),
        extraToolSets: [tools],
        // The negative control: an engine with no journal of its own (memory only, gone with the process).
        journal: journalOff ? memoryJournal() : journal,
      },
    ),
  ioFor: () => ({ emit: () => undefined, askPerson: () => Promise.resolve('allow_once') }),
});

const io = { emit: () => undefined, askPerson: () => Promise.resolve('allow_once' as const) };
const finished: Turn[] = [];
process.on('SIGTERM', () => {
  void engine.stop().then(() => {
    writeFileSync(file('result.json'), JSON.stringify({ phase, finished, drained: true }));
    process.exit(0);
  });
});

if (phase === 'start') {
  const session = await engine.runtime.createSession({
    projectId: 'p',
    title: 'restart',
    mode: 'acceptEdits',
    ceiling: { max: 'acceptEdits', reason: 'keys' },
  });
  appendFileSync(file('effects.log'), `session ${session.id}\n`);
  finished.push(await engine.runtime.runTurn(session.id, 'write two notes', io, new AbortController().signal));
} else {
  finished.push(...(await engine.resumed));
}
writeFileSync(file('result.json'), JSON.stringify({ phase, finished, drained: false }));
await engine.stop();
process.exit(0);
