/**
 * Continuing an earlier Claude Code conversation of a chat (2026-12-12, Coursework Main), through the real routes in local mode: the chat's conversations are listed newest first
 * with the one its next turn continues; continuing the original one makes it current (its account's resume row) and
 * drops the pending rewind; one not on this server, or not the chat's, is refused.
 * Negative control: before, no route listed or switched a chat's Claude Code conversation.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type {
  CodeProject,
  CodeSession,
  ListCodeSessionClaudeConversationsResult,
} from '../../../src/api/contract/index.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { localPrincipal } from '../auth/local.ts';
import { enginesRoot } from '../engines/accounts.ts';
import { accountFolders } from '../engines/sign-in.ts';
import { LOCAL_MODULES } from '../index.ts';

const TOKEN = randomBytes(24).toString('hex');

describe('a chat’s Claude Code conversations (local mode, sqlite)', () => {
  let t: TestServer;
  let root: string;
  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'cc-claude-conversations-'));
    t = await testServer({ LOCAL_TOKEN: TOKEN, PROJECTS_ROOT: root }, LOCAL_MODULES);
  });
  afterAll(async () => {
    await t.close();
    await rm(root, { recursive: true, force: true });
  });

  async function call<T>(method: string, url: string, body?: unknown, status = 200): Promise<T> {
    const response = await t.request(method, url, { token: TOKEN, ...(body === undefined ? {} : { body }) });
    expect(response.statusCode, `${method} ${url}: ${response.body}`).toBe(status);
    return (response.body === '' ? null : response.json<T>()) as T;
  }

  it('lists them, continues the original at its end, and refuses one it cannot', async () => {
    const principal = await localPrincipal(t.handle.db, new Date());
    const orgId = principal.org?.id ?? '';
    const account = randomUUID();
    const project = await call<CodeProject>('POST', '/v1/code/projects', { name: 'Duo', source: { kind: 'empty' } });
    const chat = await call<CodeSession>('POST', `/v1/code/projects/${project.id}/sessions`, { toolHost: 'server' });
    const original = randomUUID();
    const fresh = randomUUID();
    const gone = randomUUID();
    // Both transcripts under the account's folder, as Claude Code keeps them; the third is not on this server.
    const folder = path.join(accountFolders(enginesRoot(t.built.services), orgId, account).config, 'projects', '-p');
    await mkdir(folder, { recursive: true });
    for (const id of [original, fresh]) await writeFile(path.join(folder, `${id}.jsonl`), '{"cwd":"/p"}\n'.repeat(5));
    // An older, shorter copy of the original under a second account of the chat (one it ran on weeks before).
    const older = randomUUID();
    const olderFolder = path.join(accountFolders(enginesRoot(t.built.services), orgId, older).config, 'projects', '-p');
    await mkdir(olderFolder, { recursive: true });
    await writeFile(path.join(olderFolder, `${original}.jsonl`), '{"cwd":"/p"}\n');
    const db = t.handle.db;
    // The account is only a folder here (no Claude account row): its rows' account key is not checked for this setup.
    await sql`PRAGMA foreign_keys = OFF`.execute(db);
    const day = (n: number) => new Date(Date.UTC(2026, 11, n)).toISOString();
    for (const [turn, id, when] of [
      ['t1', original, day(9)],
      ['t2', original, day(10)],
      ['t3', gone, day(8)],
      ['t4', fresh, day(12)],
    ] as const)
      await sql`insert into engine_claude_turn_points (session_id, turn_id, engine_session_id, entry_id, updated_at)
        values (${chat.id}, ${turn}, ${id}, ${randomUUID()}, ${when})`.execute(db);
    await sql`insert into engine_claude_sessions (session_id, account_id, engine_session_id, updated_at)
      values (${chat.id}, ${account}, ${fresh}, ${day(12)})`.execute(db);
    await sql`insert into engine_claude_sessions (session_id, account_id, engine_session_id, updated_at)
      values (${chat.id}, ${older}, ${original}, ${day(1)})`.execute(db);
    await sql`insert into engine_claude_rewinds (session_id, engine_session_id, entry_id, created_at)
      values (${chat.id}, null, null, ${day(12)})`.execute(db);

    await sql`PRAGMA foreign_keys = ON`.execute(db);

    const url = `/v1/code/sessions/${chat.id}/claude-conversations`;
    const listed = await call<ListCodeSessionClaudeConversationsResult>('GET', url);
    expect(listed.conversations.map((each) => [each.engineSessionId, each.turns, each.available])).toEqual([
      [fresh, 1, true],
      [original, 2, true],
      [gone, 1, false],
    ]);
    // A pending rewind: none continues as it is (the next turn would start fresh).
    expect(listed.conversations.some((each) => each.current)).toBe(false);

    const after = await call<ListCodeSessionClaudeConversationsResult>('POST', url, { engineSessionId: original });
    expect(after.conversations.find((each) => each.current)?.engineSessionId).toBe(original);
    const resume = await sql<{ engine_session_id: string }>`select engine_session_id from engine_claude_sessions
      where session_id = ${chat.id} and account_id = ${account}`.execute(db);
    expect(resume.rows[0]?.engine_session_id).toBe(original);
    // The fullest copy's account is the one continued (the next turn carries it to the account the chat runs on).
    const newest = await sql<{ account_id: string }>`select account_id from engine_claude_sessions
      where session_id = ${chat.id} order by updated_at desc limit 1`.execute(db);
    expect(newest.rows[0]?.account_id).toBe(account);
    const rewinds = await sql`select * from engine_claude_rewinds where session_id = ${chat.id}`.execute(db);
    expect(rewinds.rows).toEqual([]);

    await call('POST', url, { engineSessionId: gone }, 409);
    await call('POST', url, { engineSessionId: randomUUID() }, 404);
  });
  // 2026-12-15, Sample-app: a chat taken in from a terminal ran its conversation there, so this app kept no turn
  // point or resume row of it, only the transcript reader's row; after a fresh start it could not be switched back to.
  it('lists a conversation taken in from a terminal, and continues it', async () => {
    const principal = await localPrincipal(t.handle.db, new Date());
    const orgId = principal.org?.id ?? '';
    const account = randomUUID();
    const project = await call<CodeProject>('POST', '/v1/code/projects', { name: 'Cave', source: { kind: 'empty' } });
    const chat = await call<CodeSession>('POST', `/v1/code/projects/${project.id}/sessions`, { toolHost: 'server' });
    const terminal = randomUUID();
    const fresh = randomUUID();
    const folder = path.join(accountFolders(enginesRoot(t.built.services), orgId, account).config, 'projects', '-cave');
    await mkdir(folder, { recursive: true });
    for (const id of [terminal, fresh]) await writeFile(path.join(folder, `${id}.jsonl`), '{"cwd":"/cave"}\n');
    const db = t.handle.db;
    await sql`PRAGMA foreign_keys = OFF`.execute(db);
    await sql`insert into engine_claude_transcripts (path, user_id, account_id, engine_session_id, session_id, project_id,
        origin, byte_offset, updated_at, cwd)
      values (${path.join(folder, `${terminal}.jsonl`)}, ${principal.userId}, ${account}, ${terminal}, ${chat.id},
        ${project.id}, 'terminal', 0, ${new Date(Date.UTC(2026, 10, 25)).toISOString()}, '/cave')`.execute(db);
    await sql`insert into engine_claude_sessions (session_id, account_id, engine_session_id, updated_at)
      values (${chat.id}, ${account}, ${fresh}, ${new Date(Date.UTC(2026, 11, 15)).toISOString()})`.execute(db);
    await sql`PRAGMA foreign_keys = ON`.execute(db);

    const url = `/v1/code/sessions/${chat.id}/claude-conversations`;
    const listed = await call<ListCodeSessionClaudeConversationsResult>('GET', url);
    expect(listed.conversations.map((each) => [each.engineSessionId, each.available, each.current])).toEqual([
      [fresh, true, true],
      [terminal, true, false],
    ]);
    const after = await call<ListCodeSessionClaudeConversationsResult>('POST', url, { engineSessionId: terminal });
    expect(after.conversations.find((each) => each.current)?.engineSessionId).toBe(terminal);
  });
});
