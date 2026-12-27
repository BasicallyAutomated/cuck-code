/**
 * A Codex session imported into a project's chat history, its messages in order, with nothing that has words dropped
 * for want of a shape (2026-12-01).
 * The fixture is a Codex folder holding one rollout in the shape the real codex 0.171.0 writes
 * (../../engines/testing/codex/rollout-0.171.0.jsonl: `session_meta`, `turn_context`, `response_item`s with
 * `content_item_kinds`, `task_complete`), plus the lines that file does not show: a hosted tool's call
 * (`web_search_call`), a `compacted` summary, `reasoning`, and an item of a type no reader knows yet.
 *
 * Through the real server: the bundle Codex's provider builds is applied by the Claude Code transfer's own writer, and
 * the history endpoint answers the chat:
 *  - the person's two messages and the two answers, in that order;
 *  - the web search is a tool the answer called (`web_search`);
 *  - the summary and the unknown item are the answer's plain text, marked, in the order they came;
 *  - left out, as Claude Code's own transfer leaves them out: the thinking and Codex's own context (negative controls:
 *    both are in the rollout).
 */
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ClaudeTranscript } from '../../../../src/api/contract/index.ts';
import { testServer, type TestServer } from '../../../test/harness.ts';
import { localPrincipal } from '../../auth/local.ts';
import { applyClaudeTransfer } from '../../claude-transfer/apply.ts';
import { parseBundleFiles } from '../../claude-transfer/bundle.ts';
import { CODEX_IMPORT, setPlainCodexHome } from './import.ts';

const THREAD = '01a22a00-0000-7000-8000-00000000c0de';
const T1 = '01a22a00-0000-7000-8000-0000000000t1';
const T2 = '01a22a00-0000-7000-8000-0000000000t2';
const THINKING = 'I should look this up quietly.';
const CONTEXT = '<environment_context>\n  <cwd>somewhere</cwd>\n</environment_context>';

function rollout(cwd: string): string {
  let n = 0;
  const line = (type: string, payload: object) =>
    JSON.stringify({
      timestamp: new Date(Date.UTC(2026, 10, 30, 9, 0, n)).toISOString(),
      ordinal: n++,
      type,
      payload,
    });
  const user = (text: string, turn: string, kinds: string[]) =>
    line('response_item', {
      type: 'message',
      role: 'user',
      content: [{ type: 'input_text', text }],
      internal_chat_message_metadata_passthrough: { turn_id: turn, content_item_kinds: kinds },
    });
  const answer = (text: string, turn: string) =>
    line('response_item', {
      type: 'message',
      status: 'completed',
      role: 'assistant',
      content: [{ type: 'output_text', text, annotations: [] }],
      internal_chat_message_metadata_passthrough: { turn_id: turn, content_item_kinds: ['unknown'] },
    });
  return [
    line('session_meta', { id: THREAD, cwd, cli_version: '0.171.0', source: 'cli' }),
    line('turn_context', { cwd, model: 'gpt-6.2-sol' }),
    line('event_msg', { type: 'task_started', turn_id: T1 }),
    user(CONTEXT, T1, ['environment_context']),
    user('find the vitest docs', T1, ['user.text']),
    line('response_item', {
      type: 'reasoning',
      summary: [{ type: 'summary_text', text: THINKING }],
      encrypted_content: 'gAAAA-not-read',
    }),
    line('response_item', {
      type: 'web_search_call',
      id: 'ws_1',
      status: 'completed',
      action: { type: 'search', query: 'vitest docs' },
    }),
    answer('They are at vitest.dev.', T1),
    line('event_msg', { type: 'task_complete', turn_id: T1, last_agent_message: 'They are at vitest.dev.' }),
    line('event_msg', { type: 'task_started', turn_id: T2 }),
    user('now sum up what we did', T2, ['user.text']),
    line('compacted', { message: 'The person asked where the vitest docs are; they are at vitest.dev.' }),
    line('response_item', { type: 'future_note', id: 'fn_1', text: 'An item Codex writes that no reader knows.' }),
    answer('We found the vitest docs.', T2),
    line('event_msg', { type: 'task_complete', turn_id: T2, last_agent_message: 'We found the vitest docs.' }),
  ]
    .map((one) => `${one}\n`)
    .join('');
}

describe('a Codex session, imported into a chat', () => {
  let t: TestServer;
  let scratch: string;
  let home: string;
  let codeDir: string;
  let projectId: string;

  beforeAll(async () => {
    scratch = await mkdtemp(path.join(tmpdir(), 'codex-plain-'));
    home = path.join(scratch, '.codex');
    codeDir = path.join(scratch, 'work', 'docs-site');
    await mkdir(path.join(codeDir, '.git'), { recursive: true });
    await writeFile(path.join(codeDir, 'AGENTS.md'), '# Docs site\n');
    const day = path.join(home, 'sessions', '2026', '11', '30');
    await mkdir(day, { recursive: true });
    await writeFile(path.join(day, `rollout-2026-11-30T09-00-00-${THREAD}.jsonl`), rollout(codeDir));
    setPlainCodexHome(home);
    t = await testServer({ PROJECTS_ROOT: path.join(scratch, 'projects') });
    const res = await t.request('POST', '/v1/code/projects', { body: { name: 'Docs', source: { kind: 'empty' } } });
    projectId = res.json<{ id: string }>().id;
  }, 120_000);

  afterAll(async () => {
    setPlainCodexHome(null);
    await t.close();
    await rm(scratch, { recursive: true, force: true });
  });

  it('lands as the project’s chat: the messages in order, the hosted tool a call, the rest as plain text', async () => {
    const bundle = await CODEX_IMPORT.bundleOf(t.built.services, codeDir, codeDir);
    expect(bundle).toMatchObject({ chats: 1, messages: 4 });
    const principal = await localPrincipal(t.handle.db, new Date());
    const transfer = await applyClaudeTransfer(t.built.services, principal, projectId, parseBundleFiles(bundle.files), {
      analysis: false,
    });
    expect(transfer.status).not.toBe('failed');
    const history = await t.request('GET', `/v1/code/projects/${projectId}/claude-transfers/${transfer.id}/history`);
    expect(history.statusCode, history.body).toBe(200);
    const [chat] = history.json<{ transcripts: ClaudeTranscript[] }>().transcripts;
    expect(chat?.sessionId).toBe(THREAD);
    const turns = chat?.turns ?? [];
    expect(turns.map((turn) => [turn.role, turn.text.split('\n')[0]])).toEqual([
      ['user', 'find the vitest docs'],
      ['assistant', 'They are at vitest.dev.'],
      ['user', 'now sum up what we did'],
      ['assistant', '[Codex compacted the conversation; its summary:]'],
    ]);
    expect(turns[1]?.tools).toEqual(['web_search']);
    const last = turns[3]?.text ?? '';
    const order = [
      'The person asked where the vitest docs are',
      '[Codex future_note]\nAn item Codex writes that no reader knows.',
      'We found the vitest docs.',
    ].map((part) => last.indexOf(part));
    expect(order.every((at) => at >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    // Left out as Claude Code's transfer leaves them out; both are in the rollout (negative controls).
    const all = turns.map((turn) => turn.text).join('\n');
    expect(all).not.toContain(THINKING);
    expect(all).not.toContain('<environment_context>');
    const raw = await readFile(
      path.join(home, 'sessions', '2026', '11', '30', `rollout-2026-11-30T09-00-00-${THREAD}.jsonl`),
      'utf8',
    );
    expect(raw).toContain(THINKING);
    expect(raw).toContain('<environment_context>');
  });
});
