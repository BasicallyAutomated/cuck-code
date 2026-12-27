/**
 * Proof ("one chat everywhere" phase 2, 2026-12-02: a rewind that works without a checkpoint and on every
 * harness). Through the REAL server (SQLite, its routes, its sessions), the scripted stand-ins (`claude`, `opencode`:
 * ../engines/testing) and a scripted model for this app's agent; no vendor key, no billed call.
 *
 *   A  CLAUDE CODE, EXACT: rewinding turn 2 of 3 of a Claude Code chat (it has no checkpoint) succeeds as a
 *      conversation-only rewind; the next run forks Claude Code's own conversation through turn 1
 *      (`--resume <old> --resume-session-at <turn 1's last entry> --fork-session`), so it remembers turn 1 only, and is
 *      handed nothing (it has seen every kept turn); the turn after resumes the fork as usual
 *   B  CLAUDE CODE, FALLBACK: on a binary older than the flags, the same rewind lets the conversation go: the next run
 *      has no `--resume`, its reply says it starts fresh, and the handoff it is given holds turn 1 only
 *   C  OPENCODE: a rewind lets its conversation go; the next turn starts fresh with the handoff of the kept turns only
 *   D  THIS APP'S AGENT: the journal gets the rewind, so a compaction through turn 3 no longer stands; the next turn's
 *      history is turn 1 and the new words, with no summary and no rewound turn
 *   E  files: asking for the files on a turn with no checkpoint is refused, saying the conversation can still be rewound
 *
 * Negative control: on the code before this change (`aefdf10df`) every rewind here is refused (A, B, C fail at their first rewind), and D's compaction survives
 * the rewind (no journal record), so its next turn still sends the summary of the rewound turns.
 */
import type { ModelEvent, ModelMessage, ModelPort } from '@cuckcode/agent-runtime';
import { sessionHistory } from '@cuckcode/agent-runtime';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createMemoryToolHost } from '../../../packages/tool-host/src/memory/index.ts';
import type {
  CodeSession,
  CodeSessionRunsOn,
  CursorPage,
  Message,
  RewindCodeSessionResult,
  StreamEvent,
} from '../../../src/api/contract/index.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { localPrincipal } from '../auth/local.ts';
import { makeOpenCodeFixture } from '../chat-harnesses/opencode/testing/fixture.ts';
import { localEngineOf } from '../engine/local.ts';
import { claudeCodeInstall } from '../engines/claude-install.ts';
import { ensureAccountFolders } from '../engines/sign-in.ts';
import { standInBinary } from '../engines/testing/stand-ins.ts';
import { makeWorld, type World } from '../engines/testing/world.ts';
import { setSessionHosting } from './hosting.ts';
import { REWOUND_FRESH_TEXT } from './on-claude-code.ts';
import { reply } from './service.ts';

const TURN_MS = 30_000;

interface Reply {
  readonly events: StreamEvent[];
  readonly done: Promise<void>;
}

describe('a rewind without a checkpoint, on Claude Code and OpenCode', () => {
  let world: World;
  let base = '';
  let scratch = '';
  let claude = '';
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
    const sent: Reply = { events, done };
    await Promise.race([
      sent.done,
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
  /** The id of the person's message that says `words` (`<turn>:in`). */
  const askedId = async (sessionId: string, words: string): Promise<string> => {
    const found = (await messages(sessionId)).find((message) => message.role === 'user' && message.content === words);
    if (found === undefined) throw new Error(`no message "${words}"`);
    return found.id;
  };
  const claudeSession = async (): Promise<string> => {
    const id = (
      await ok<CodeSession>('POST', `/v1/code/projects/${world.projects.p1}/sessions`, { toolHost: 'server' })
    ).id;
    await ok('PATCH', `/v1/code/sessions/${id}/runs-on`, { peer: null, claudeCode: true });
    return id;
  };
  /** What the stand-in `claude` was last started with, and what its last message carried before the words. */
  const lastArgv = (): string[] =>
    (JSON.parse(readFileSync(join(xFolder, 'seen.json'), 'utf8')) as { argv: string[] }).argv;
  const lastPreamble = (): string =>
    JSON.parse(readFileSync(join(xFolder, 'preambles.jsonl'), 'utf8').trim().split('\n').at(-1) ?? '""') as string;
  const flagOf = (argv: readonly string[], name: string): string | null => {
    const at = argv.indexOf(name);
    return at < 0 ? null : (argv[at + 1] ?? null);
  };

  beforeAll(async () => {
    scratch = realpathSync(mkdtempSync(join(tmpdir(), 'rewind-anywhere-')));
    claude = await standInBinary(scratch, 'claude');
    const fixture = await makeOpenCodeFixture(scratch);
    world = await makeWorld({
      CLAUDE_CODE_BINARY: claude,
      OPENCODE_BINARY: await standInBinary(scratch, 'opencode'),
      OPENCODE_DATA_DIR: fixture.dataDir,
      CODEX_BINARY: join(scratch, 'no-codex-here'),
      CODEX_DATA_DIR: join(scratch, 'no-codex-home'),
      LOCAL_SANDBOX: 'off',
      MEMORY_LEARN_QUIET_MS: '600000',
    });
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

  it('A: a Claude Code chat rewound at turn 2 of 3 forks its own conversation through turn 1', async () => {
    const sessionId = await claudeSession();
    for (const words of ['one', 'two', 'three']) expect(await send(sessionId, words)).toContain(`echo: ${words}`);
    const old = flagOf(lastArgv(), '--resume');
    expect(old).not.toBeNull();
    const rewound = await call<RewindCodeSessionResult>(
      'POST',
      `/v1/code/sessions/${sessionId}/messages/${await askedId(sessionId, 'two')}/rewind`,
      {},
    );
    expect(rewound.status, JSON.stringify(rewound.json)).toBe(200);
    expect(rewound.json).toMatchObject({ restore: 'conversation', continues: 'exact', restored: [], deleted: [] });
    expect(rewound.json.droppedMessageIds).toHaveLength(4);
    const left = await messages(sessionId);
    expect(left.map((message) => message.role)).toEqual(['user', 'assistant']);
    expect(left[0]?.content).toBe('one');

    // Claude Code remembers turn 1 only, and is handed nothing: it has seen every turn the chat keeps.
    expect(await send(sessionId, 'HISTORY')).toContain('history: one (as acct-X)');
    const forked = lastArgv();
    expect(flagOf(forked, '--resume')).toBe(old);
    expect(flagOf(forked, '--resume-session-at')).not.toBeNull();
    expect(forked).toContain('--fork-session');
    expect(lastPreamble()).not.toContain('Earlier in this session');
    // The turn after resumes the fork as usual.
    expect(await send(sessionId, 'HISTORY')).toContain('history: one / HISTORY (as acct-X)');
    const after = lastArgv();
    expect(flagOf(after, '--resume')).not.toBe(old);
    expect(after).not.toContain('--resume-session-at');
  }, 120_000);

  it('B: on a binary older than the flags, the next turn starts fresh with the handoff of turn 1 only', async () => {
    await standInBinary(scratch, 'claude', { CLAUDE_STAND_IN_VERSION: '2.1.200' });
    expect((await claudeCodeInstall(world.t.built.services, true)).version).toBe('2.1.200');
    try {
      const sessionId = await claudeSession();
      for (const words of ['alpha', 'beta', 'gamma']) await send(sessionId, words);
      const rewound = await ok<RewindCodeSessionResult>(
        'POST',
        `/v1/code/sessions/${sessionId}/messages/${await askedId(sessionId, 'beta')}/rewind`,
      );
      expect(rewound).toMatchObject({ restore: 'conversation', continues: 'summary' });
      const said = await send(sessionId, 'HISTORY');
      expect(said.startsWith(REWOUND_FRESH_TEXT)).toBe(true);
      expect(said).toContain('history: none');
      expect(lastArgv()).not.toContain('--resume');
      const handoff = lastPreamble();
      expect(handoff).toContain('Earlier in this session');
      expect(handoff).toContain('alpha');
      expect(handoff).not.toContain('beta');
      expect(handoff).not.toContain('gamma');
    } finally {
      await standInBinary(scratch, 'claude');
      await claudeCodeInstall(world.t.built.services, true);
    }
  }, 120_000);

  it('C: an OpenCode chat rewound starts a fresh conversation with the handoff of the kept turns', async () => {
    const sessionId = (
      await ok<CodeSession>('POST', `/v1/code/projects/${world.projects.p4}/sessions`, { toolHost: 'server' })
    ).id;
    await ok<CodeSessionRunsOn>('PATCH', `/v1/code/sessions/${sessionId}/runs-on`, { peer: null, harness: 'opencode' });
    for (const words of ['first-oc', 'second-oc', 'third-oc']) expect(await send(sessionId, words)).toContain(words);
    const rewound = await ok<RewindCodeSessionResult>(
      'POST',
      `/v1/code/sessions/${sessionId}/messages/${await askedId(sessionId, 'second-oc')}/rewind`,
      {},
    );
    expect(rewound).toMatchObject({ restore: 'conversation', continues: 'summary' });
    const kept = await sql<{ n: number }>`
      select count(*) as n from engine_harness_sessions where session_id = ${sessionId}
    `.execute(world.t.handle.db);
    expect(Number(kept.rows[0]?.n)).toBe(0);
    // The stand-in echoes the whole message it was sent: the handoff of turn 1, and nothing of the rewound turns.
    const said = await send(sessionId, 'fourth-oc');
    expect(said).toContain('Earlier in this session');
    expect(said).toContain('first-oc');
    expect(said).not.toContain('second-oc');
    expect(said).not.toContain('third-oc');
  }, 120_000);

  it('E: the files of a turn with no checkpoint are refused, and the conversation can still be rewound', async () => {
    const sessionId = await claudeSession();
    await send(sessionId, 'only');
    const refused = await call<{ error: { message: string } }>(
      'POST',
      `/v1/code/sessions/${sessionId}/messages/${await askedId(sessionId, 'only')}/rewind`,
      { restore: 'conversation_and_files' },
    );
    expect(refused.status).toBe(400);
    expect(JSON.stringify(refused.json)).toContain('You can still rewind the conversation');
    expect(await messages(sessionId)).toHaveLength(2);
  }, 60_000);
});

// ---------------------------------------------------------------------------------------------------------------------

const done = (stopReason: 'end_turn', modelId: string | null): ModelEvent => ({
  type: 'done',
  stopReason,
  modelId: modelId ?? 'default-model',
  tier: 'standard',
  usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 },
  hops: [],
});

/** Every turn call's messages, as sent (the turn's own calls offer tools; any other call just answers). */
const requests: (readonly ModelMessage[])[] = [];
const model: ModelPort = {
  // eslint-disable-next-line @typescript-eslint/require-await -- a stream that answers at once
  async *stream(request) {
    if (request.tools.length > 0) requests.push(structuredClone(request.messages));
    yield { type: 'text.delta', text: 'ok' };
    yield done('end_turn', request.modelId);
  },
};

describe('a rewind on this app’s own agent drops a compaction over the rewound turns', () => {
  const TOKEN = randomBytes(24).toString('hex');
  let t: TestServer;
  let root: string;

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), 'rewind-agent-'));
    t = await testServer({ LOCAL_TOKEN: TOKEN, PROJECTS_ROOT: root });
    setSessionHosting(t.built.services, {
      model: () => model,
      toolHost: () =>
        Promise.resolve({
          host: createMemoryToolHost({ files: { 'a.md': 'hello' } }),
          dispose: () => Promise.resolve(),
        }),
    });
  });
  afterAll(async () => {
    setSessionHosting(t.built.services, null);
    await t.close();
    await rm(root, { recursive: true, force: true });
  });

  async function call<T>(method: string, url: string, body?: unknown): Promise<T> {
    const response = await t.request(method, url, { token: TOKEN, ...(body === undefined ? {} : { body }) });
    expect(response.statusCode, response.body).toBe(200);
    return (response.body === '' ? null : response.json<T>()) as T;
  }
  async function turn(sessionId: string, content: string): Promise<void> {
    const principal = await localPrincipal(t.handle.db, new Date());
    const events = reply(
      t.built.services,
      principal,
      sessionId,
      `r-${randomBytes(4).toString('hex')}`,
      content,
      new AbortController().signal,
    );
    // The reply runs as it is read: read to its end.
    for (let next = await events.next(); next.done !== true; next = await events.next());
  }
  const texts = (messages: readonly ModelMessage[]): string => JSON.stringify(messages);

  it('D: the journal has the rewind, the compaction through turn 3 falls, the next turn sends turn 1 only', async () => {
    const projectId = (
      await call<{ id: string }>('POST', '/v1/code/projects', { name: 'Rewind', source: { kind: 'empty' } })
    ).id;
    const session = await call<CodeSession>('POST', `/v1/code/projects/${projectId}/sessions`, {
      toolHost: 'server',
      permissionMode: 'ask',
    });
    await call('PATCH', `/v1/code/sessions/${session.id}`, { modelId: 'openai/scripted' });
    for (const words of ['q-one', 'q-two', 'q-three']) await turn(session.id, words);
    const replies = (
      await call<CursorPage<Message>>('GET', `/v1/code/sessions/${session.id}/messages?limit=50`)
    ).data.filter((message) => message.role === 'assistant');
    expect(replies).toHaveLength(3);
    const [, second, third] = replies;
    const journal = localEngineOf(t.built.services)?.journalFor(session.id) ?? null;
    if (journal === null || second === undefined || third === undefined) throw new Error('no journal or turns');
    // A compaction that summarised the session through turn 3.
    await journal.append(
      {
        kind: 'compaction',
        sessionId: session.id,
        throughTurnId: third.id,
        summary: 'SUMMARY-OF-ALL-THREE',
        shrunk: [],
      },
      Date.now(),
    );
    await turn(session.id, 'q-check');
    expect(texts(requests.at(-1) ?? [])).toContain('SUMMARY-OF-ALL-THREE');

    const rewound = await call<RewindCodeSessionResult>(
      'POST',
      `/v1/code/sessions/${session.id}/messages/${second.id}/rewind`,
      { restore: 'conversation' },
    );
    expect(rewound).toMatchObject({ restore: 'conversation', continues: 'exact' });
    const entries = await journal.forSession(session.id);
    expect(entries.some((entry) => entry.record.kind === 'rewind' && entry.record.fromTurnId === second.id)).toBe(true);
    expect(sessionHistory(entries).compaction).toBeNull();

    await turn(session.id, 'q-four');
    const sent = texts(requests.at(-1) ?? []);
    expect(sent).toContain('q-one');
    expect(sent).toContain('q-four');
    expect(sent).not.toContain('SUMMARY-OF-ALL-THREE');
    expect(sent).not.toContain('q-two');
    expect(sent).not.toContain('q-three');
    expect(sent).not.toContain('q-check');
  }, 60_000);
});
