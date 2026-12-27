/**
 * The server under test in verify-self-upgrade (A3.22): the real engine (server/features/engine/engine.ts) and the
 * real agent runtime, in a container whose image the deploy runner replaces. Everything lives in `$STATE` (a
 * volume): the engine's journal, `sessions.json` (the session store, standing in for the hub's database),
 * `effects.log` (one line per write that RAN, with the version that ran it) and `checkpoints.log`.
 *
 * One scripted session: start a job on the worker, write notes a, b and c (each takes WRITE_MS), read the worker
 * job's whole output back, end. HTTP (the deploy's health gate and the verify): GET /version, GET /login (a page),
 * GET /api/items (a read of the store), POST /api/start, GET /api/state.
 *
 * Env: APP_VERSION, APP_PORT, STATE, WORKER_PORT, WRITE_MS, and the switches the negative control and the mutants
 * flip: DRAIN=off (SIGTERM ends the process at once: an upgrade with no drain), JOURNAL=memory (a journal that dies
 * with the process), REATTACH=off (the read opens a new worker session instead of reattaching by id).
 */
import { appendFileSync, existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { connect } from 'node:net';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import {
  createRuntime,
  memoryJournal,
  type AgentSession,
  type CheckpointPort,
  type SessionStorePort,
  type Turn,
} from '@cuckcode/agent-runtime';
import { CODE_PROFILE } from '@cuckcode/agent-runtime/profiles';
import { startEngine } from '../../../server/features/engine/engine.ts';
import { WorkerLink, type WorkerSession } from '../../../packages/tool-host/src/wire/index.ts';
import { frameSocket } from './frame-socket.ts';
import { scriptedModel, upgradeTools, type WorkerJobs } from './self-upgrade-session.ts';

const env = (name: string, fallback: string): string => process.env[name] ?? fallback;
const VERSION = env('APP_VERSION', '?');
const STATE = env('STATE', '/state');
const file = (name: string): string => join(STATE, name);
const log = (line: string): void => {
  process.stdout.write(`${new Date().toISOString()} [${VERSION}] ${line}\n`);
};

interface Stored {
  sessions: Record<string, AgentSession>;
  turns: Record<string, Turn>;
}
const load = (): Stored =>
  existsSync(file('sessions.json'))
    ? (JSON.parse(readFileSync(file('sessions.json'), 'utf8')) as Stored)
    : { sessions: {}, turns: {} };
const save = (stored: Stored): void => {
  // Written whole and renamed into place: a reader (or a killed process) never sees half a file.
  writeFileSync(`${file('sessions.json')}.tmp`, JSON.stringify(stored));
  renameSync(`${file('sessions.json')}.tmp`, file('sessions.json'));
};

const sessions: SessionStorePort = {
  createSession(draft) {
    const stored = load();
    const id = `session-${randomUUID()}`;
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
    appendFileSync(file('checkpoints.log'), `${VERSION} ${request.label}\n`);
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

// The worker link: one TCP connection to the worker, redialled while it is down; sessions are opened by id.
const link = new WorkerLink();
const open = new Map<string, Promise<WorkerSession>>();
function dial(): void {
  const socket = connect(Number(env('WORKER_PORT', '0')), '127.0.0.1');
  socket.once('connect', () => {
    link.attach(frameSocket(socket));
    log('worker link up');
  });
  socket.once('close', () => setTimeout(dial, 500).unref());
  socket.on('error', () => undefined);
}
dial();
const jobs: WorkerJobs = {
  session(s) {
    // Reattach: the worker still holds session `s` and its process (they belong to the worker, not to this
    // connection). REATTACH=off is the mutant: a fresh session, which knows nothing of the job.
    const id = env('REATTACH', 'on') === 'off' ? `fresh-${randomUUID()}` : s;
    let found = open.get(id);
    if (found === undefined) {
      found = link.openSession(id, '/work', 'bypass');
      open.set(id, found);
    }
    return found;
  },
  newSessionId: () => `job-${randomUUID()}`,
};

const io = { emit: () => undefined, askPerson: () => Promise.resolve('allow_once' as const) };
const engine = startEngine({
  journalPath: env('JOURNAL', 'file') === 'memory' ? ':memory:' : file('journal.db'),
  runtime: (journal) =>
    createRuntime(
      {
        model: scriptedModel,
        toolHost: null,
        sessions,
        memory: null,
        reviewer: null,
        ledger: null,
        placement: null,
        git: null,
        checkpoints,
        clock: { now: () => Date.now(), sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)) },
        newId: () => randomUUID(),
      },
      CODE_PROFILE,
      {
        jsonSchemaOf: () => ({ type: 'object' }),
        extraToolSets: [
          upgradeTools({
            version: VERSION,
            writeMs: Number(env('WRITE_MS', '1500')),
            effects: (line) => {
              appendFileSync(file('effects.log'), `${VERSION} ${line}\n`);
            },
            jobs,
          }),
        ],
        journal: env('JOURNAL', 'file') === 'memory' ? memoryJournal() : journal,
      },
    ),
  ioFor: () => io,
  onError: (error, where) => {
    log(`engine ${where}: ${error instanceof Error ? error.message : String(error)}`);
  },
});
void engine.resumed.then((turns) => {
  log(`resumed ${String(turns.length)} turn(s): ${turns.map((t) => t.status).join(', ')}`);
});

const reply = (response: import('node:http').ServerResponse, status: number, body: unknown, type = 'json'): void => {
  response.writeHead(status, { 'content-type': type === 'json' ? 'application/json' : 'text/html' });
  response.end(type === 'json' ? JSON.stringify(body) : String(body));
};
function route(url: string, method: string | undefined, response: import('node:http').ServerResponse): void {
  if (url === '/version') reply(response, 200, { version: VERSION });
  else if (url === '/login') reply(response, 200, '<form id="sign-in"></form>', 'html');
  // The health gate's read: a real read of the store.
  else if (url === '/api/items') reply(response, 200, { items: Object.keys(load().turns).length });
  else if (url === '/api/state') reply(response, 200, { version: VERSION, ...load() });
  else if (url === '/api/start' && method === 'POST') {
    void (async () => {
      const session = await engine.runtime.createSession({
        projectId: 'verify',
        title: 'self-upgrade',
        mode: 'acceptEdits',
        ceiling: { max: 'acceptEdits', reason: 'keys' },
      });
      appendFileSync(file('effects.log'), `${VERSION} session ${session.id}\n`);
      const turn = await engine.runtime.runTurn(session.id, 'do the job', io, new AbortController().signal);
      log(`turn ${turn.id} ${turn.status}`);
    })().catch((error: unknown) => {
      log(`start: ${error instanceof Error ? error.message : String(error)}`);
    });
    reply(response, 202, { started: true });
  } else reply(response, 404, { error: 'not found' });
}
const server = createServer((request, response) => {
  route(request.url ?? '/', request.method, response);
});
server.listen(Number(env('APP_PORT', '8000')), '127.0.0.1', () => {
  log(`listening; drain ${env('DRAIN', 'on')}, journal ${env('JOURNAL', 'file')}`);
});

process.on('SIGTERM', () => {
  if (env('DRAIN', 'on') === 'off') {
    log('SIGTERM: exiting at once (no drain)');
    process.exit(0);
  }
  log('SIGTERM: draining');
  void engine.stop().then(() => {
    log('drained');
    process.exit(0);
  });
});
