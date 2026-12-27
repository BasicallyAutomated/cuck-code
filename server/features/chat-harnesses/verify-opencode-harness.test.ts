/**
 * Proof (2026-11-29), through the REAL server (its SQLite, routes, sessions service,
 * imports runner and ../engines/run.ts), with the scripted stand-in `opencode serve` (../engines/testing/
 * stand-in-opencode.ts) and an OpenCode storage fixture (./opencode/testing/fixture.ts); no vendor is called.
 *
 *   A  the list names all four harnesses: OpenCode available on the person's key account, Codex not installed here
 *   B  a chat converted to OpenCode runs its turn on `opencode serve` as that account: its words stream into the reply
 *      and are saved, "Runs on" says OpenCode (the account), the run used the account's own OpenCode folder and the
 *      account's base URL as its provider, its model by OpenCode's own name, and its session is kept for the next turn
 *   C  Convert to Codex is refused with the reason (no `codex` on this machine); to Cuck Code and back works
 *   D  Import › Another coding app: OpenCode's project comes in with its files, its chats as history, its instruction
 *      files as rules and its config as documents, the secret in its config removed; "Continue" from it runs on
 *      OpenCode with the imported chats in what it is told
 *   E  negative controls: a gone folder is refused at the request; with the key account revoked, converting to
 *      OpenCode is refused saying what to add, and an OpenCode chat's next message is refused, never moved elsewhere
 */
import { randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type {
  ChatHarnessList,
  ClaudeTranscript,
  CodeImportJob,
  CodeSession,
  CodeSessionRunsOn,
  ContinueFromClaudeResult,
  HarnessImportSourceList,
  StreamEvent,
} from '../../../src/api/contract/index.ts';
import { folderOfProject } from '../project-folders/folder.ts';
import { standInBinary } from '../engines/testing/stand-ins.ts';
import { makeWorld, type World } from '../engines/testing/world.ts';
import { OPENCODE_NEEDS_ACCOUNT } from './opencode/runtime.ts';

/** What Codex says when its binary is not on this machine (this world names one that is not there). */
const CODEX_NOT_INSTALLED = 'Codex isn’t installed on this machine (the `codex` command was not found).';
import {
  FIXTURE_GONE_ID,
  FIXTURE_PROJECT_ID,
  FIXTURE_SECRET,
  makeOpenCodeFixture,
  type OpenCodeFixture,
} from './opencode/testing/fixture.ts';

const TURN_MS = 30_000;

interface Reply {
  readonly events: StreamEvent[];
  readonly done: Promise<void>;
}

describe('OpenCode as a chat harness and an import source', () => {
  let world: World;
  let base = '';
  let scratch = '';
  let fixture: OpenCodeFixture;

  const call = async (method: string, url: string, body?: unknown): Promise<{ status: number; json: unknown }> => {
    const response = await fetch(`${base}${url}`, {
      method,
      headers: {
        authorization: `Bearer ${world.alice.accessToken}`,
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const text = await response.text();
    return { status: response.status, json: text === '' ? null : (JSON.parse(text) as unknown) };
  };
  const ok = async <T>(method: string, url: string, body?: unknown): Promise<T> => {
    const answer = await call(method, url, body);
    if (answer.status !== 200)
      throw new Error(`${method} ${url}: ${String(answer.status)} ${JSON.stringify(answer.json)}`);
    return answer.json as T;
  };
  const send = (sessionId: string, content: string): Reply => {
    const runKey = `run-${randomBytes(6).toString('hex')}`;
    const events: StreamEvent[] = [];
    const done = (async () => {
      const response = await fetch(`${base}/v1/code/sessions/${sessionId}/messages`, {
        method: 'POST',
        headers: { authorization: `Bearer ${world.alice.accessToken}`, 'content-type': 'application/json' },
        body: JSON.stringify({ clientMessageId: `${runKey}-q`, assistantClientMessageId: runKey, content }),
      });
      if (response.body === null) throw new Error(`send: ${String(response.status)}`);
      if (response.status !== 200) {
        const error = JSON.parse(await response.text()) as Extract<StreamEvent, { type: 'message.error' }>['error'];
        events.push({ type: 'message.error', messageId: runKey, error });
        return;
      }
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
    return { events, done };
  };
  const finish = async (reply: Reply): Promise<Reply> => {
    await Promise.race([
      reply.done,
      new Promise((_, fail) => {
        setTimeout(() => {
          fail(new Error('the reply did not end'));
        }, TURN_MS).unref();
      }),
    ]);
    return reply;
  };
  const textOf = (reply: Reply): string =>
    reply.events.flatMap((event) => (event.type === 'message.delta' ? [event.delta] : [])).join('');
  const errorOf = (reply: Reply): string =>
    reply.events.flatMap((event) => (event.type === 'message.error' ? [JSON.stringify(event.error)] : [])).join(' ');
  const newSession = async (projectId: string): Promise<string> =>
    (await ok<CodeSession>('POST', `/v1/code/projects/${projectId}/sessions`, { toolHost: 'server' })).id;
  const projectDir = async (projectId: string): Promise<string> => {
    const dir = await folderOfProject(world.t.built.services, projectId);
    if (dir === null) throw new Error(`no folder for ${projectId}`);
    return dir;
  };

  beforeAll(async () => {
    scratch = realpathSync(mkdtempSync(join(tmpdir(), 'opencode-harness-')));
    fixture = await makeOpenCodeFixture(scratch);
    const opencode = await standInBinary(scratch, 'opencode');
    world = await makeWorld({
      OPENCODE_BINARY: opencode,
      OPENCODE_DATA_DIR: fixture.dataDir,
      CODEX_BINARY: join(scratch, 'no-codex-here'),
      CODEX_DATA_DIR: join(scratch, 'no-codex-home'),
      LOCAL_SANDBOX: 'off',
    });
    await world.t.built.app.listen({ host: '127.0.0.1', port: 0 });
    const bound = world.t.built.app.server.address();
    if (typeof bound !== 'object' || bound === null) throw new Error('the server did not listen');
    base = `http://127.0.0.1:${String(bound.port)}`;
  }, 120_000);

  afterAll(async () => {
    await world.close();
    rmSync(scratch, { recursive: true, force: true });
  });

  it('A: lists all four harnesses, OpenCode available on the key account, Codex not installed here', async () => {
    const list = await ok<ChatHarnessList>('GET', '/v1/chat-harnesses');
    expect(list.harnesses.map((harness) => harness.id)).toEqual(['cuck-code', 'claude-code', 'opencode', 'codex']);
    const opencode = list.harnesses.find((harness) => harness.id === 'opencode');
    expect(opencode?.availability).toEqual({ state: 'available' });
    expect(opencode?.install).toEqual({ installed: true, version: '0.9.9' });
    expect(opencode?.accounts.map((account) => account.label)).toContain('acct-K');
    expect(opencode?.models.some((model) => model.id.startsWith('openai/'))).toBe(true);
    expect(list.harnesses.find((harness) => harness.id === 'codex')?.availability).toEqual({
      state: 'unavailable',
      reason: 'not-installed',
      detail: CODEX_NOT_INSTALLED,
    });
  });

  it('B: a chat converted to OpenCode runs its turn there, as the account, and keeps its session', async () => {
    const sessionId = await newSession(world.projects.p4);
    const converted = await ok<CodeSessionRunsOn>('PATCH', `/v1/code/sessions/${sessionId}/runs-on`, {
      peer: null,
      harness: 'opencode',
    });
    expect(converted.harness).toBe('opencode');
    expect(converted.engine).toMatchObject({ kind: 'harness', harness: 'opencode', account: { label: 'acct-K' } });
    const reply = await finish(send(sessionId, 'hello opencode'));
    expect(errorOf(reply)).toBe('');
    expect(textOf(reply)).toContain('echo: ');
    expect(textOf(reply)).toContain('hello opencode');
    const dir = await projectDir(world.projects.p4);
    const seen = JSON.parse(readFileSync(join(dir, 'seen-opencode.json'), 'utf8')) as {
      dataHome: string;
      hadKey: boolean;
      provider: { cuck?: { options?: { baseURL?: string; apiKey?: string } } } | null;
    };
    // Its own OpenCode folder for this account (kept, so the next turn resumes), the account's key, its base URL.
    expect(seen.dataHome).toBe(join(world.accountsRoot, world.actor.orgId, world.key.id, 'opencode', 'data'));
    expect(seen.hadKey).toBe(true);
    expect(seen.provider?.cuck?.options?.baseURL).toBe('https://models.example.com/v1');
    expect(seen.provider?.cuck?.options?.apiKey).toBe('{env:OPENAI_API_KEY}');
    const asked = JSON.parse(readFileSync(join(dir, 'asked-opencode.json'), 'utf8')) as { model: string };
    expect(asked.model.startsWith('cuck/')).toBe(true);
    const kept = await sql<{ engine_session_id: string; harness: string }>`
      select engine_session_id, harness from engine_harness_sessions where session_id = ${sessionId}
    `.execute(world.t.handle.db);
    expect(kept.rows).toEqual([{ engine_session_id: 'ses_stand_in', harness: 'opencode' }]);
    // The turn is the session's: saved with its words.
    const second = await finish(send(sessionId, 'and again'));
    expect(textOf(second)).toContain('and again');
  });

  it('C: Codex is refused with why; Cuck Code and back to OpenCode work', async () => {
    const sessionId = await newSession(world.projects.p4);
    const codex = await call('PATCH', `/v1/code/sessions/${sessionId}/runs-on`, { peer: null, harness: 'codex' });
    expect(codex.status).toBe(400);
    expect(JSON.stringify(codex.json)).toContain(CODEX_NOT_INSTALLED);
    await ok('PATCH', `/v1/code/sessions/${sessionId}/runs-on`, { peer: null, harness: 'opencode' });
    const back = await ok<CodeSessionRunsOn>('PATCH', `/v1/code/sessions/${sessionId}/runs-on`, {
      peer: null,
      harness: 'cuck-code',
    });
    expect(back.harness).toBe('cuck-code');
    expect(back.engine.kind).toBe('agent');
  });

  it('D: imports an OpenCode project with its chats, instructions and config, and continues it on OpenCode', async () => {
    const sources = await ok<HarnessImportSourceList>('GET', '/v1/code/harness-import-sources');
    const source = sources.sources.find((entry) => entry.id === 'opencode');
    expect(source?.availability).toEqual({ state: 'available' });
    expect(source?.projects.find((project) => project.key === FIXTURE_PROJECT_ID)).toMatchObject({
      importable: true,
      chats: 2,
    });
    const started = await ok<CodeImportJob>('POST', '/v1/code/imports', {
      projects: [
        {
          name: 'tiny-math',
          source: { kind: 'harness', harness: 'opencode', project: FIXTURE_PROJECT_ID },
          analysis: false,
        },
      ],
    });
    await world.t.runJobs();
    const job = await ok<CodeImportJob>('GET', `/v1/code/imports/${started.id}`);
    const item = job.items[0];
    expect(item?.phase).toBe('done');
    expect(item?.sourceKind).toBe('harness');
    expect(item?.harness).toMatchObject({ state: 'done', chats: 2, instructionFiles: 3, configFiles: 2, error: null });
    const projectId = item?.projectId ?? '';
    const transferId = item?.harness?.transferId ?? '';
    // The files, read from the folder OpenCode named.
    const dir = await projectDir(projectId);
    expect(await readFile(join(dir, 'src.ts'), 'utf8')).toContain('add');
    // The chats as the project's history.
    const history = await ok<{ transcripts: readonly ClaudeTranscript[] }>(
      'GET',
      `/v1/code/projects/${projectId}/claude-transfers/${transferId}/history`,
    );
    expect(history.transcripts.map((transcript) => transcript.sessionId).sort()).toEqual(['ses_newer', 'ses_older']);
    const all = JSON.stringify(history.transcripts);
    expect(all).toContain('Added subtract in src.ts.');
    expect(all).not.toContain(FIXTURE_SECRET);
    // The file OpenCode's `instructions` names became a rules file; its config and agent are documents.
    const transfer = await ok<{ applied: { rules: { written: number }; memoryDocuments: number } }>(
      'GET',
      `/v1/code/projects/${projectId}/claude-transfers/${transferId}`,
    );
    expect(transfer.applied.rules.written).toBeGreaterThanOrEqual(1);
    expect(transfer.applied.memoryDocuments).toBeGreaterThanOrEqual(2);
    const written = (await readdir(dir, { recursive: true })).map(String);
    expect(written.some((file) => file.endsWith('docs-style.md'))).toBe(true);
    // Continue from it, on OpenCode: what it is told holds the imported chats.
    const continued = await ok<ContinueFromClaudeResult>(
      'POST',
      `/v1/code/projects/${projectId}/claude-transfers/${transferId}/continue`,
    );
    await ok('PUT', '/v1/ai-pools', {
      level: 'project',
      ownerId: projectId,
      accountIds: [world.key.id],
      borrowFrom: null,
    });
    await ok('PATCH', `/v1/code/sessions/${continued.sessionId}/runs-on`, { peer: null, harness: 'opencode' });
    const reply = await finish(send(continued.sessionId, 'carry on'));
    expect(errorOf(reply)).toBe('');
    expect(textOf(reply)).toContain('carry on');
    expect(textOf(reply)).toContain('Add a subtract function');
  });

  it('E: a gone folder is refused; without an account OpenCode is refused, saying what to add', async () => {
    const gone = await call('POST', '/v1/code/imports', {
      projects: [{ name: 'old', source: { kind: 'harness', harness: 'opencode', project: FIXTURE_GONE_ID } }],
    });
    expect(gone.status).toBe(400);
    expect(JSON.stringify(gone.json)).toContain('not on this machine');
    // An OpenCode chat, then its only account revoked.
    const sessionId = await newSession(world.projects.p4);
    await ok('PATCH', `/v1/code/sessions/${sessionId}/runs-on`, { peer: null, harness: 'opencode' });
    await ok('PATCH', `/v1/ai-accounts/${world.key.id}`, { revoked: true });
    const refused = await call('PATCH', `/v1/code/sessions/${await newSession(world.projects.p4)}/runs-on`, {
      peer: null,
      harness: 'opencode',
    });
    expect(refused.status).toBe(400);
    expect(JSON.stringify(refused.json)).toContain(OPENCODE_NEEDS_ACCOUNT);
    const view = await ok<CodeSessionRunsOn>('GET', `/v1/code/sessions/${sessionId}/runs-on`);
    expect(view.engine).toMatchObject({ kind: 'refused', harness: 'opencode', reason: OPENCODE_NEEDS_ACCOUNT });
    const reply = await finish(send(sessionId, 'anyone there'));
    expect(errorOf(reply)).toContain(OPENCODE_NEEDS_ACCOUNT);
    expect(textOf(reply)).toBe('');
  });
});
