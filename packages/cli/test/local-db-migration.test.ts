/**
 * L.10 (5): the CLI's own `<state>/local.db` is moved into the app folder's engine once, and never written again.
 *
 *  1. a real local.db, written by the retired in-process runtime (LocalBackend over LocalStore, a scripted model): a
 *     project, a session with a finished turn, a turn left running and a ledger row;
 *  2. the first `--server local` launch (`connect`, which boots the engine in this process) moves it: the project and
 *     the session answer through the engine's API with their ids, the session's settings (title, mode, client host)
 *     kept, its messages listed from the moved turn, the running turn interrupted, the ledger row the engine's, and the
 *     launch says what it moved;
 *  3. a project removed afterwards stays removed: the second launch imports nothing (the marker row), and
 *     local.db is byte for byte what it was (it was only read);
 *  4. negative control: the old path (`legacyLocal`) writes local.db; the default path, on a fresh state folder,
 *     makes none.
 *
 * Mutant `importTwice` (the marker ignored): the second launch brings the deleted project back and the ledger twice
 * (caught by check 3).
 */
import { createHash, randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterAll, describe, expect, it } from 'vitest';
import type { ModelPort } from '@cuckcode/agent-runtime';
import { envName } from '../src/brand.ts';
import { connect } from '../src/connect.ts';
import { engineClient } from '../src/engine/client.ts';
import { closeEngine, openEngine } from '../src/engine/open.ts';
import { LocalBackend } from '../src/local/backend.ts';
import { engineDbOf, localDbOf } from '../src/local/migrate.ts';
import { LocalStore } from '../src/local/store.ts';
import { cliPaths } from '../src/paths.ts';

const temps: string[] = [];
afterAll(async () => {
  for (const dir of temps) await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

type Env = Record<string, string | undefined>;

async function home(): Promise<{ readonly env: Env; readonly appDir: string; readonly stateDir: string }> {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'local-db-migration-'));
  temps.push(dir);
  const appDir = path.join(dir, 'app');
  const stateDir = path.join(dir, 'state');
  return {
    appDir,
    stateDir,
    env: {
      PATH: process.env['PATH'],
      HOME: dir,
      [envName('APP_DIR')]: appDir,
      [envName('CONFIG_DIR')]: path.join(dir, 'config'),
      [envName('STATE_DIR')]: stateDir,
      LOCAL_VAULT_STORE: 'file',
      NO_COLOR: '1',
      // The legacy path's key check (never sent anywhere: nothing here calls a vendor).
      ANTHROPIC_API_KEY: 'sk-never-sent-0123456789',
    },
  };
}

const usage = { inputTokens: 3, outputTokens: 2, cacheReadTokens: 0, cacheWriteTokens: 0 };
const scripted: ModelPort = {
  async *stream() {
    await Promise.resolve();
    yield { type: 'text.delta', text: 'an earlier answer' };
    yield { type: 'done', stopReason: 'end_turn', modelId: 's', tier: null, usage, hops: [] };
  },
};

interface Legacy {
  readonly projectId: string;
  readonly sessionId: string;
  readonly runningTurnId: string;
}

/** Writes local.db the way the retired runtime did: a real turn through LocalBackend, plus a turn left running. */
async function writeLegacyDb(stateDir: string): Promise<Legacy> {
  const store = LocalStore.open(localDbOf(stateDir), randomUUID);
  const backend = new LocalBackend({ store, model: scripted });
  const signal = new AbortController().signal;
  try {
    const project = await backend.request(
      'createCodeProject',
      { body: { name: 'earlier work', source: { kind: 'empty' } } },
      { signal },
    );
    const session = await backend.request(
      'startCodeSession',
      {
        path: { projectId: project.id },
        body: { toolHost: 'client', permissionMode: 'acceptEdits', title: 'the earlier session' },
      },
      { signal },
    );
    await backend.startStream(
      {
        kind: 'code',
        sessionId: session.id,
        streamId: randomUUID(),
        request: { clientMessageId: 'c1', assistantClientMessageId: 'a1', content: 'an earlier question' },
      },
      { signal, onEvent: () => undefined },
    );
    const [done] = store.turnsOf(session.id);
    if (done === undefined) throw new Error('the legacy turn did not finish');
    const runningTurnId = randomUUID();
    await store
      .sessions()
      .saveTurn({ ...done, id: runningTurnId, status: 'running', startedAt: done.startedAt + 1_000 });
    store.recordCall({
      at: Date.now(),
      model: 's',
      inputTokens: 3,
      outputTokens: 2,
      context: { kind: 'session', sessionId: session.id, projectId: project.id },
    });
    return { projectId: project.id, sessionId: session.id, runningTurnId };
  } finally {
    // Closes the store too.
    backend.dispose();
  }
}

const hashOf = async (file: string): Promise<string> =>
  createHash('sha256')
    .update(await readFile(file))
    .digest('hex');

function rows<T>(appDir: string, query: string, ...params: string[]): T[] {
  const db = new DatabaseSync(engineDbOf(appDir), { readOnly: true });
  try {
    return db.prepare(query).all(...params) as unknown as T[];
  } finally {
    db.close();
  }
}

const launch = (env: Env) => connect({ mock: false, server: 'local', paths: cliPaths(env), env });

/** Checks 1–3 on one folder; `mutant` launches the second time with the marker ignored. */
async function twoLaunches(mutant: boolean) {
  const { env, appDir, stateDir } = await home();
  const legacy = await writeLegacyDb(stateDir);
  const before = await hashOf(localDbOf(stateDir));

  // Launch 1: the engine moves it.
  const first = await launch(env);
  const project = await first.client.api.getCodeProject(legacy.projectId);
  const session = await first.client.api.getCodeSession(legacy.sessionId);
  const messages = await first.client.api.listCodeSessionMessages(legacy.sessionId, { limit: 50 });
  const notice = first.notice;
  await first.dispose();
  // Removed after the import (the app has no project delete yet: the row goes, and its sessions and turns with it).
  const db = new DatabaseSync(engineDbOf(appDir));
  try {
    db.exec('pragma foreign_keys = on');
    db.prepare('delete from code_projects where id = ?').run(legacy.projectId);
  } finally {
    db.close();
  }

  // Launch 2 (through `openEngine`, the launcher API, so the mutant's seam reaches it).
  const second = await openEngine({ env, ...(mutant ? { seams: { ignoreMarker: true } } : {}) });
  const client = await engineClient(second);
  const back = await client.api.getCodeProject(legacy.projectId).then(
    () => true,
    () => false,
  );
  client.dispose();
  await closeEngine(second);
  return {
    legacy,
    project,
    session,
    messages,
    notice,
    second: second.localDb,
    back,
    ledger: rows<{ n: number }>(
      appDir,
      "select count(*) as n from ai_ledger where cost_gap = 'imported from the CLI'",
    )[0]?.n,
    turns: rows<{ id: string; status: string }>(appDir, 'select id, status from agent_turns order by started_at'),
    unchanged: (await hashOf(localDbOf(stateDir))) === before,
  };
}

describe('the CLI’s local.db moves into the engine once', () => {
  it('the first launch moves projects, sessions, turns and the ledger; the second moves nothing', async () => {
    const run = await twoLaunches(false);
    // 2. Through the engine's API, with their ids and settings.
    expect(run.project.name).toBe('earlier work');
    expect(run.session.title).toBe('the earlier session');
    expect(run.session.permissionMode).toBe('acceptEdits');
    expect(run.session.toolHost).toBe('client');
    const texts = JSON.stringify(run.messages.data);
    expect(texts).toContain('an earlier question');
    expect(texts).toContain('an earlier answer');
    expect(run.notice).toContain('1 project(s), 1 session(s), 2 turn(s)');
    // 3. The second launch: nothing moved, the deleted project stays deleted, local.db only read.
    expect(run.second.state).toBe('done-before');
    expect(run.back).toBe(false);
    expect(run.unchanged).toBe(true);
    expect(run.ledger).toBe(1);
  }, 120_000);

  it('the moved turns: the finished one done, the one left running interrupted; the ledger row the engine’s', async () => {
    const { env, appDir, stateDir } = await home();
    const legacy = await writeLegacyDb(stateDir);
    const first = await launch(env);
    await first.dispose();
    const turns = rows<{ id: string; status: string }>(
      appDir,
      'select id, status from agent_turns order by started_at',
    );
    expect(turns.map((turn) => turn.status)).toEqual(['done', 'interrupted']);
    expect(turns[1]?.id).toBe(legacy.runningTurnId);
    const ledger = rows<{ session_id: string; context_kind: string; input_tokens: number }>(
      appDir,
      'select session_id, context_kind, input_tokens from ai_ledger',
    );
    expect(ledger).toEqual([{ session_id: legacy.sessionId, context_kind: 'session', input_tokens: 3 }]);
    expect(rows<{ n: number }>(appDir, 'select count(*) as n from cli_local_db_imports')[0]?.n).toBe(1);
  }, 120_000);

  it('L.14: the moved project is in the readable layout at once: <projects>/<its name>, its setting stored', async () => {
    const { env, appDir, stateDir } = await home();
    const legacy = await writeLegacyDb(stateDir);
    const first = await launch(env);
    await first.dispose();
    const settings = rows<{ folder: string | null }>(
      appDir,
      'select folder from project_folder_settings where project_id = ?',
      legacy.projectId,
    );
    expect(settings).toEqual([{ folder: 'earlier work' }]);
    expect(existsSync(path.join(appDir, 'projects', 'earlier work'))).toBe(true);
    // Not in the layout before L.14 (the engine's move has nothing left to do for it).
    expect(existsSync(path.join(appDir, 'projects', 'org'))).toBe(false);
  }, 120_000);

  it('negative control: the old path writes local.db; the default path makes none', async () => {
    const old = await home();
    const legacy = await connect({
      mock: false,
      server: 'local',
      paths: cliPaths(old.env),
      env: old.env,
      legacyLocal: true,
    });
    await legacy.client.api.createCodeProject({ name: 'old path', source: { kind: 'empty' } });
    await legacy.dispose();
    expect(existsSync(localDbOf(old.stateDir))).toBe(true);

    const fresh = await home();
    const engine = await launch(fresh.env);
    await engine.client.api.createCodeProject({ name: 'new path', source: { kind: 'empty' } });
    await engine.dispose();
    expect(existsSync(localDbOf(fresh.stateDir))).toBe(false);
    expect(rows<{ name: string }>(fresh.appDir, 'select name from code_projects')).toEqual([{ name: 'new path' }]);
  }, 120_000);

  it('mutant importTwice: the deleted project comes back and the ledger doubles (caught by check 3)', async () => {
    const run = await twoLaunches(true);
    expect(run.second.state).toBe('imported');
    expect(run.back).toBe(true);
    expect(run.ledger).toBe(2);
  }, 120_000);
});
