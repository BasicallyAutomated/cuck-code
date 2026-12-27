/**
 * A chat's turn on Codex (./turn.ts `startOnCodex`), on the real server, a real session and the stand-in `codex`:
 *
 *  - the turn streams Codex's words into the reply and is saved done; its thread is kept for the account;
 *  - the next turn resumes that thread (the stand-in refuses a thread it has none of, so a resume that worked is one);
 *  - out of usage, the turn fails saying so and until when, and the account is marked out;
 *  - signed out (no sign-in in the account's CODEX_HOME: the negative control), the turn fails saying to sign in.
 */
import { randomBytes } from 'node:crypto';
import { rm, writeFile } from 'node:fs/promises';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Turn } from '@cuckcode/agent-runtime';
import type { AiAccount, CodeSession } from '../../../../src/api/contract/index.ts';
import { testServer, type TestServer } from '../../../test/harness.ts';
import { accountsDb } from '../../accounts/repo.ts';
import { localPrincipal, LOCAL_ORG_ID, LOCAL_USER_ID } from '../../auth/local.ts';
import { enginesRoot } from '../../engines/accounts.ts';
import { ensureAccountFolders } from '../../engines/sign-in.ts';
import { standInBinary } from '../../engines/testing/stand-ins.ts';
import { pgSessionStore } from '../../sessions/store.ts';
import { startOnCodex, type CodexThreadStore } from './turn.ts';

describe('a chat’s turn on Codex', () => {
  let t: TestServer;
  let scratch: string;
  let plan: AiAccount;
  let session: CodeSession;
  let auth: string;
  const threads = new Map<string, string>();
  const store: CodexThreadStore = {
    resumeIdOf: (_services, _owner, sessionId, accountId) =>
      Promise.resolve(threads.get(`${sessionId}:${accountId}`) ?? null),
    saveResumeId: (_services, _owner, sessionId, accountId, threadId) => {
      threads.set(`${sessionId}:${accountId}`, threadId);
      return Promise.resolve();
    },
  };
  const handoff = { sectionFor: () => Promise.resolve(null), markSeen: () => Promise.resolve() };
  const owner = { userId: LOCAL_USER_ID, orgId: LOCAL_ORG_ID };

  beforeAll(async () => {
    scratch = await mkdtemp(path.join(tmpdir(), 'codex-turn-'));
    const codex = await standInBinary(scratch, 'codex');
    t = await testServer({ PROJECTS_ROOT: path.join(scratch, 'projects'), CODEX_BINARY: codex, LOCAL_SANDBOX: 'off' });
    const res = await t.request('POST', '/v1/ai-accounts', {
      body: { label: 'gpt-plan', kind: 'chatgpt-subscription', vendor: 'openai-compatible', scope: 'person' },
    });
    plan = res.json<AiAccount>();
    const folders = await ensureAccountFolders(enginesRoot(t.built.services), LOCAL_ORG_ID, plan.id);
    auth = path.join(folders.config, 'auth.json');
    await writeFile(auth, JSON.stringify({ auth_mode: 'chatgpt', stand_in: true }));
    const project = (
      await t.request('POST', '/v1/code/projects', { body: { name: 'Shop', source: { kind: 'empty' } } })
    ).json<{
      id: string;
    }>();
    const started = await t.request('POST', `/v1/code/projects/${project.id}/sessions`, {
      body: { toolHost: 'server' },
    });
    expect(started.statusCode, started.body).toBe(200);
    session = started.json<CodeSession>();
  }, 120_000);
  afterAll(async () => {
    await t.close();
    await rm(scratch, { recursive: true, force: true });
  });

  async function turn(content: string): Promise<Turn> {
    const services = t.built.services;
    const principal = await localPrincipal(t.handle.db, new Date());
    const agent = await pgSessionStore({ services, owner, newId: () => randomBytes(16).toString('hex') }).getSession(
      session.id,
    );
    if (agent === null) throw new Error('no session');
    await startOnCodex(
      {
        services,
        principal,
        session: agent,
        runKey: `run-${randomBytes(6).toString('hex')}`,
        content,
        choice: {},
        account: { accountId: plan.id, label: plan.label, billed: false },
        runTools: () => Promise.resolve({ tools: [], prompt: null, close: () => Promise.resolve() }),
        extras: {},
      },
      { store, handoff },
    );
    for (let i = 0; i < 200; i += 1) {
      const [newest] = await pgSessionStore({ services, owner, newId: () => '' }).listTurns(session.id, { limit: 1 });
      if (newest?.input === content && newest.status !== 'running') return newest;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error('the turn did not end');
  }

  const words = (done: Turn): string =>
    done.steps.flatMap((step) => (step.kind === 'model' ? [step.text] : [])).join('');

  it('streams Codex’s answer into the turn and keeps its thread', async () => {
    const done = await turn('hello there');
    expect(done.status).toBe('done');
    expect(words(done)).toContain('echo:');
    expect(threads.get(`${session.id}:${plan.id}`)).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('resumes the thread for the next turn', async () => {
    const before = threads.get(`${session.id}:${plan.id}`);
    const done = await turn('and again');
    expect(done.status).toBe('done');
    expect(threads.get(`${session.id}:${plan.id}`)).toBe(before);
  });

  it('out of usage: the turn says so and until when, and the account is marked out', async () => {
    const done = await turn('LIMIT please');
    expect(done.status).toBe('failed');
    expect(done.error).toMatch(/gpt-plan is out of Codex usage until \d{4}-/);
    const row = await accountsDb(t.handle.db)
      .selectFrom('ai_accounts')
      .selectAll()
      .where('id', '=', plan.id)
      .executeTakeFirstOrThrow();
    expect(row.status).toBe('limited');
    await accountsDb(t.handle.db)
      .updateTable('ai_accounts')
      .set({ status: 'active', limited_until: null, limited_reason: null })
      .where('id', '=', plan.id)
      .execute();
  });

  it('signed out (negative control): the turn fails saying to sign in', async () => {
    await rm(auth);
    threads.clear();
    const done = await turn('hello once more');
    expect(done.status).toBe('failed');
    expect(done.error).toContain('not signed in to Codex');
  });
});
