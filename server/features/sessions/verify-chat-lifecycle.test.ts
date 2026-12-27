/**
 * Proof (design notes 2026-12-02 § C: archive, delete to a 30-day Trash, purge, clear; re-typed from
 * cc/chat-lifecycle 690ec106a). Through the REAL server (SQLite, its routes, its sessions, the transcript watcher) and
 * the scripted stand-in `claude` (../engines/testing); no vendor key, no billed call.
 *
 *   A  ARCHIVE: a chat archived is on the Archived list as `closed`, Unarchive brings it back open; DELETE: it goes to
 *      the Trash (hidden, its pending approval cancelled, its attention item dismissed, its purge 30 days on), Restore
 *      brings it back, and "Delete forever" purges it: its turns, events, resume row and approval go, its Claude Code
 *      transcript and sidecars are deleted from the account folder, the watcher's row is retired so the transcript
 *      put back is never read in again, and the AI ledger row stays
 *   B  CLEAR on Claude Code: the next run has no `--resume` and no handoff and remembers nothing; the cleared messages
 *      stay in the transcript (all before `clearedAt`)
 *
 * Negative control: on main before this change Delete removed the session outright (no Trash, no Restore), and none
 * of archive, the shelf, restore or clear existed (A and B fail at their first call).
 */
import { randomBytes, randomUUID } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sql, type Kysely } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type {
  CodeSession,
  CursorPage,
  ListCodeShelfResult,
  Message,
  StreamEvent,
} from '../../../src/api/contract/index.ts';
import { ensureAccountFolders } from '../engines/sign-in.ts';
import { standInBinary } from '../engines/testing/stand-ins.ts';
import { makeWorld, type World } from '../engines/testing/world.ts';
import { purgeDueSessions } from './purge.ts';

const TURN_MS = 30_000;
const DAY_MS = 24 * 60 * 60_000;

/** One row of `table`, every NOT NULL column without a default filled with a value of its type unless given. */
async function seedRow(db: Kysely<unknown>, table: string, given: Readonly<Record<string, unknown>>): Promise<void> {
  const columns = await sql<{ name: string; type: string; notnull: number; dflt_value: unknown; pk: number }>`
    select name, type, "notnull", dflt_value, pk from pragma_table_info(${table})`.execute(db);
  const row: Record<string, unknown> = {};
  for (const column of columns.rows) {
    if (column.name in given) row[column.name] = given[column.name];
    else if ((column.notnull === 1 || column.pk === 1) && column.dflt_value === null) {
      const type = column.type.toLowerCase();
      row[column.name] = type.includes('uuid')
        ? randomUUID()
        : type.includes('int') || type.includes('numeric') || type.includes('bool')
          ? 0
          : type.includes('json')
            ? '{}'
            : type.includes('time')
              ? new Date().toISOString()
              : 'x';
    }
  }
  const names = Object.keys(row);
  await sql`insert into ${sql.table(table)} (${sql.join(names.map((name) => sql.ref(name)))})
    values (${sql.join(names.map((name) => row[name]))})`.execute(db);
}

const countOf = async (db: Kysely<unknown>, query: ReturnType<typeof sql<{ n: number }>>): Promise<number> =>
  (await query.execute(db)).rows[0]?.n ?? 0;

describe('archive, delete and clear a Claude Code chat', () => {
  let world: World;
  let base = '';
  let scratch = '';
  let xFolder = '';

  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- the caller names the answer's shape
  const call = async <T>(method: string, url: string, body?: unknown): Promise<{ status: number; json: T }> => {
    const response = await fetch(`${base}${url}`, {
      method,
      headers: {
        authorization: `Bearer ${world.alice.accessToken}`,
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const text = await response.text();
    return { status: response.status, json: (text === '' ? null : JSON.parse(text)) as T };
  };
  const ok = async <T>(method: string, url: string, body?: unknown): Promise<T> => {
    const answer = await call<T>(method, url, body);
    if (answer.status !== 200)
      throw new Error(`${method} ${url}: ${String(answer.status)} ${JSON.stringify(answer.json)}`);
    return answer.json;
  };
  const send = async (sessionId: string, content: string): Promise<string> => {
    const runKey = `run-${randomBytes(6).toString('hex')}`;
    const events: StreamEvent[] = [];
    const done = (async () => {
      const response = await fetch(`${base}/v1/code/sessions/${sessionId}/messages`, {
        method: 'POST',
        headers: { authorization: `Bearer ${world.alice.accessToken}`, 'content-type': 'application/json' },
        body: JSON.stringify({ clientMessageId: `${runKey}-q`, assistantClientMessageId: runKey, content }),
      });
      if (response.body === null) throw new Error(`send: ${String(response.status)}`);
      const decoder = new TextDecoder();
      let buffer = '';
      for await (const chunk of response.body) {
        buffer += decoder.decode(chunk, { stream: true });
        let newline = buffer.indexOf('\n');
        while (newline >= 0) {
          const line = buffer.slice(0, newline);
          buffer = buffer.slice(newline + 1);
          if (line.startsWith('data: ')) events.push(JSON.parse(line.slice(6)) as StreamEvent);
          newline = buffer.indexOf('\n');
        }
      }
    })();
    await Promise.race([
      done,
      new Promise((_, fail) => {
        setTimeout(() => {
          fail(new Error('the reply did not end'));
        }, TURN_MS).unref();
      }),
    ]);
    return events.flatMap((event) => (event.type === 'message.delta' ? [event.delta] : [])).join('');
  };
  const messages = async (sessionId: string) =>
    (await ok<CursorPage<Message>>('GET', `/v1/code/sessions/${sessionId}/messages?limit=50`)).data;
  const listed = async (): Promise<readonly CodeSession[]> =>
    (await ok<CursorPage<CodeSession>>('GET', `/v1/code/projects/${world.projects.p1}/sessions?limit=50`)).data;
  const shelf = async (which: 'archived' | 'trash') =>
    (await ok<ListCodeShelfResult>('GET', `/v1/code/shelf?shelf=${which}`)).entries;
  const claudeSession = async (): Promise<string> => {
    const id = (
      await ok<CodeSession>('POST', `/v1/code/projects/${world.projects.p1}/sessions`, { toolHost: 'server' })
    ).id;
    await ok('PATCH', `/v1/code/sessions/${id}/runs-on`, { peer: null, claudeCode: true });
    return id;
  };
  const lastArgv = (): string[] =>
    (JSON.parse(readFileSync(join(xFolder, 'seen.json'), 'utf8')) as { argv: string[] }).argv;
  const lastPreamble = (): string =>
    JSON.parse(readFileSync(join(xFolder, 'preambles.jsonl'), 'utf8').trim().split('\n').at(-1) ?? '""') as string;
  const flagOf = (argv: readonly string[], name: string): string | null => {
    const at = argv.indexOf(name);
    return at < 0 ? null : (argv[at + 1] ?? null);
  };
  /** Where the stand-in keeps the conversation's transcript under account X. */
  const transcriptOf = (engineId: string): string | null => {
    for (const folder of readdirSync(join(xFolder, 'projects'))) {
      const file = join(xFolder, 'projects', folder, `${engineId}.jsonl`);
      if (existsSync(file)) return file;
    }
    return null;
  };
  const db = (): Kysely<unknown> => world.t.handle.db as unknown as Kysely<unknown>;
  const sync = async (): Promise<void> => {
    await ok('POST', `/v1/code/projects/${world.projects.p1}/claude-code-sessions/sync`, {});
  };

  beforeAll(async () => {
    scratch = realpathSync(mkdtempSync(join(tmpdir(), 'chat-lifecycle-')));
    const claude = await standInBinary(scratch, 'claude');
    world = await makeWorld({ CLAUDE_CODE_BINARY: claude, LOCAL_SANDBOX: 'off', MEMORY_LEARN_QUIET_MS: '600000' });
    await world.t.built.app.listen({ host: '127.0.0.1', port: 0 });
    const bound = world.t.built.app.server.address();
    if (typeof bound !== 'object' || bound === null) throw new Error('the server did not listen');
    base = `http://127.0.0.1:${String(bound.port)}`;
    xFolder = (await ensureAccountFolders(world.accountsRoot, world.actor.orgId, world.x.id)).config;
  }, 120_000);

  afterAll(async () => {
    await world.close();
    rmSync(scratch, { recursive: true, force: true });
  });

  it('A: archive and unarchive; delete to the Trash and restore; Delete forever purges it all but the ledger', async () => {
    const sessionId = await claudeSession();
    for (const words of ['one', 'two']) expect(await send(sessionId, words)).toContain(`echo: ${words}`);
    const engineId = flagOf(lastArgv(), '--resume');
    if (engineId === null) throw new Error('the second turn did not resume');
    const transcript = transcriptOf(engineId);
    if (transcript === null) throw new Error('no transcript');
    const kept = readFileSync(transcript, 'utf8');
    // What Claude Code keeps beside a session's transcript.
    const sidecars = [
      join(transcript.slice(0, -'.jsonl'.length), 'subagents', 'agent-1.jsonl'),
      join(xFolder, 'file-history', engineId, 'a.txt'),
      join(xFolder, 'todos', `${engineId}-agent-1.json`),
    ];
    for (const file of sidecars) {
      mkdirSync(join(file, '..'), { recursive: true });
      writeFileSync(file, '{}');
    }
    // The watcher knows the file as the chat's.
    await sync();
    const watched = await sql<{ session_id: string | null; origin: string }>`
      select session_id, origin from engine_claude_transcripts where path = ${transcript}`.execute(db());
    expect(watched.rows[0]?.session_id).toBe(sessionId);
    // What other modules keep for it: attention, an approval waiting, a ledger row.
    const now = new Date().toISOString();
    const { orgId, userId } = world.actor;
    await seedRow(db(), 'attention_items', {
      user_id: userId,
      org_id: orgId,
      kind: 'permission',
      project_id: world.projects.p1,
      source: JSON.stringify({ kind: 'session', sessionId }),
      status: 'open',
      urgency: 'normal',
    });
    await seedRow(db(), 'approval_requests', {
      org_id: orgId,
      created_by: userId,
      conversation_id: sessionId,
      status: 'pending',
      mode: 'live',
      expiry_action: 'reject',
    });
    await seedRow(db(), 'ai_ledger', { org_id: orgId, user_id: userId, outcome: 'failed', created_at: now });
    await sql`update ai_ledger set session_id = ${sessionId} where session_id is null`.execute(db());
    const ledgerBefore = await countOf(db(), sql`select count(*) as n from ai_ledger where session_id = ${sessionId}`);
    expect(ledgerBefore).toBeGreaterThan(0);

    // Archive: on the Archived list as `closed`; Unarchive: open again.
    const archived = await ok<CodeSession>('PATCH', `/v1/code/sessions/${sessionId}`, { archived: true });
    expect(archived.status).toBe('closed');
    expect(archived.archivedAt).not.toBeNull();
    expect((await shelf('archived')).map((entry) => entry.session.id)).toContain(sessionId);
    const back = await ok<CodeSession>('PATCH', `/v1/code/sessions/${sessionId}`, { archived: false });
    expect(back).toMatchObject({ status: 'idle', archivedAt: null });

    // Delete: into the Trash, hidden, its holds let go; Restore brings it back; delete again.
    expect((await call('DELETE', `/v1/code/sessions/${sessionId}`)).status).toBe(204);
    expect((await call('GET', `/v1/code/sessions/${sessionId}`)).status).toBe(404);
    expect((await listed()).map((session) => session.id)).not.toContain(sessionId);
    const inTrash = (await shelf('trash')).find((entry) => entry.session.id === sessionId);
    expect(Date.parse(inTrash?.purgeAt ?? '') - Date.now()).toBeGreaterThan(30 * DAY_MS - 60_000);
    expect(
      await countOf(
        db(),
        sql`select count(*) as n from approval_requests where conversation_id = ${sessionId}
        and status = 'cancelled'`,
      ),
    ).toBe(1);
    expect(
      await countOf(
        db(),
        sql`select count(*) as n from attention_items where status = 'dismissed'
        and json_extract(source, '$.sessionId') = ${sessionId}`,
      ),
    ).toBe(1);
    expect(await ok<CodeSession>('POST', `/v1/code/trash/${sessionId}/restore`)).toMatchObject({ status: 'idle' });
    // A purge leaves a session outside the Trash alone, and "Delete forever" finds none.
    expect(await purgeDueSessions(world.t.built.services)).toBe(0);
    expect((await call('DELETE', `/v1/code/trash/${sessionId}`)).status).toBe(404);
    expect((await call('DELETE', `/v1/code/sessions/${sessionId}`)).status).toBe(204);

    // Delete forever: off the Trash at once, purged by the job.
    expect(await ok<{ purged: number }>('DELETE', `/v1/code/trash/${sessionId}`)).toEqual({ purged: 1 });
    expect((await shelf('trash')).map((entry) => entry.session.id)).not.toContain(sessionId);
    expect(await purgeDueSessions(world.t.built.services)).toBe(1);

    for (const [table, column] of [
      ['agent_sessions', 'id'],
      ['agent_turns', 'session_id'],
      ['agent_turn_events', 'session_id'],
      ['engine_claude_sessions', 'session_id'],
      ['approval_requests', 'conversation_id'],
    ] as const)
      expect(
        await countOf(db(), sql`select count(*) as n from ${sql.table(table)} where ${sql.ref(column)} = ${sessionId}`),
        `${table} keeps rows of the purged session`,
      ).toBe(0);
    expect(await countOf(db(), sql`select count(*) as n from ai_ledger where session_id = ${sessionId}`)).toBe(
      ledgerBefore,
    );
    // Its Claude Code transcript and what Claude Code kept beside it are gone; the watcher's row is retired.
    expect(existsSync(transcript)).toBe(false);
    for (const file of sidecars) expect(existsSync(file), file).toBe(false);
    const retired = await sql<{ session_id: string | null; origin: string }>`
      select session_id, origin from engine_claude_transcripts where path = ${transcript}`.execute(db());
    expect(retired.rows).toEqual([{ session_id: null, origin: 'app' }]);
    // Put back (a terminal's copy), it is never read in again.
    const before = (await listed()).length;
    writeFileSync(transcript, kept);
    await sync();
    expect((await listed()).length).toBe(before);
  }, 180_000);

  it('B: Clear on Claude Code: no --resume, no handoff, nothing remembered; the old messages stay behind it', async () => {
    const sessionId = await claudeSession();
    for (const words of ['one', 'two']) await send(sessionId, words);
    expect(flagOf(lastArgv(), '--resume')).not.toBeNull();
    const cleared = await ok<CodeSession>('POST', `/v1/code/sessions/${sessionId}/clear`);
    expect(cleared.clearedAt).not.toBeNull();
    expect(cleared.messageCount).toBe(0);
    const old = await messages(sessionId);
    expect(old.map((message) => message.content.split('\n')[0])).toHaveLength(4);
    for (const message of old) expect(message.createdAt < (cleared.clearedAt ?? '')).toBe(true);

    expect(await send(sessionId, 'HISTORY')).toContain('history: none');
    expect(lastArgv()).not.toContain('--resume');
    expect(lastPreamble()).not.toContain('Earlier in this session');
    const after = await messages(sessionId);
    expect(after).toHaveLength(6);
    expect(after.slice(4).every((message) => message.createdAt >= (cleared.clearedAt ?? ''))).toBe(true);
  }, 120_000);
});
