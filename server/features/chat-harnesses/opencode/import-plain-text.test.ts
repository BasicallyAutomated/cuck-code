/**
 * An OpenCode session imported into a project's chat history, its messages in order, with nothing that has words
 * dropped for want of a shape (2026-12-01). The fixture is an `opencode.db` in the newer layout, its rows shaped as OpenCode 2.3.0 writes them (read on
 * buildhost, 2026-12-01: `session_message` of type user, assistant with text / reasoning / tool items and a
 * `provider.error`, synthetic shell and subagent results, a `<system-reminder>`, compaction, model switch, system,
 * idle), plus a message type no reader knows yet.
 *
 * Through the real server: the bundle OpenCode's provider builds is applied by the Claude Code transfer's own writer,
 * and the history endpoint answers the chat:
 *  - the person's two messages (the first with the file it attached) and the two answers, in that order;
 *  - the answers' tools by name; the subagent's result, the summary, the switch, the error and the unknown message as
 *    marked plain text, in the order they came;
 *  - left out, as Claude Code's transfer leaves them out: reasoning, OpenCode's own context (`system`, the
 *    `<system-reminder>`) and `idle` (negative controls: all are in the database).
 */
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ClaudeTranscript } from '../../../../src/api/contract/index.ts';
import { testServer, type TestServer } from '../../../test/harness.ts';
import { localPrincipal } from '../../auth/local.ts';
import { applyClaudeTransfer } from '../../claude-transfer/apply.ts';
import { parseBundleFiles } from '../../claude-transfer/bundle.ts';
import { OPENCODE_IMPORT } from './import.ts';

const PROJECT = 'prj_plaintext01';
const THINKING = 'Maybe I should check the tests first.';
const REMINDER = '<system-reminder>\nYou are in Plan mode.\n</system-reminder>';
const NOTICE = "Today's date is now: Tue Dec 01 2026";

function makeDb(dataDir: string, worktree: string): string {
  const file = path.join(dataDir, 'opencode.db');
  const db = new DatabaseSync(file);
  db.exec(`
    create table project (id text primary key, worktree text not null, name text, time_created integer not null,
      time_updated integer not null, time_archived integer);
    create table session_v2 (id text primary key, project_id text not null, parent_id text, title text,
      time_created integer not null, time_updated integer not null, time_archived integer);
    create table session_message (id text primary key, session_id text not null, type text not null,
      seq integer not null, time_created integer not null, time_updated integer not null, data text not null);
  `);
  const at = Date.UTC(2026, 10, 30, 9, 0, 0);
  db.prepare('insert into project values (?, ?, ?, ?, ?, null)').run(PROJECT, worktree, null, at, at);
  db.prepare('insert into session_v2 values (?, ?, null, ?, ?, ?, null)').run('ses_plain', PROJECT, 'Fix', at, at + 99);
  const say = db.prepare('insert into session_message values (?, ?, ?, ?, ?, ?, ?)');
  const rows: [string, object][] = [
    [
      'user',
      {
        time: { created: at },
        text: 'fix the failing test',
        files: [{ filename: 'spec.md', mime: 'text/markdown', url: 'data:text/markdown;base64,eA==' }],
        agents: [],
      },
    ],
    ['system', { metadata: { notice: 'instructions' }, text: NOTICE, description: 'Instructions updated: core/date' }],
    [
      'assistant',
      {
        agent: 'build',
        content: [
          { type: 'reasoning', text: THINKING },
          { type: 'tool', id: 't1', name: 'shell', state: { status: 'completed', input: { command: 'pnpm test' } } },
        ],
      },
    ],
    ['synthetic', { metadata: { source: 'subagent' }, text: 'The subagent found the typo in math.ts.' }],
    ['synthetic', { text: REMINDER }],
    [
      'assistant',
      {
        agent: 'build',
        content: [
          { type: 'tool', id: 't2', name: 'edit', state: { status: 'completed' } },
          { type: 'text', text: 'Fixed the typo in math.ts.' },
        ],
      },
    ],
    ['idle', { outcome: 'succeeded' }],
    ['user', { time: { created: at + 50 }, text: 'and the docs?', files: [], agents: [] }],
    ['compaction', { status: 'completed', reason: 'auto', summary: '## Objective\n- Fix the failing math test.' }],
    [
      'model-switched',
      { model: { id: 'claude-opus-5-5', providerID: 'anthropic' }, previous: { id: 'k3', providerID: 'fireworks' } },
    ],
    [
      'assistant',
      { agent: 'build', content: [], error: { type: 'provider.error', message: 'The account is suspended.' } },
    ],
    ['handoff-note', { text: 'A message type OpenCode may add later.' }],
    ['assistant', { agent: 'build', content: [{ type: 'text', text: 'The docs were already right.' }] }],
  ];
  rows.forEach(([type, data], index) => {
    say.run(
      `msg_${String(index).padStart(3, '0')}`,
      'ses_plain',
      type,
      index + 1,
      at + index,
      at + index,
      JSON.stringify(data),
    );
  });
  db.close();
  return file;
}

describe('an OpenCode session, imported into a chat', () => {
  let t: TestServer;
  let scratch: string;
  let worktree: string;
  let projectId: string;
  let dbFile: string;

  beforeAll(async () => {
    scratch = await mkdtemp(path.join(tmpdir(), 'opencode-plain-'));
    const dataDir = path.join(scratch, 'opencode-data');
    worktree = path.join(scratch, 'math');
    await mkdir(dataDir, { recursive: true });
    await mkdir(worktree, { recursive: true });
    dbFile = makeDb(dataDir, worktree);
    t = await testServer({ PROJECTS_ROOT: path.join(scratch, 'projects'), OPENCODE_DATA_DIR: dataDir });
    const res = await t.request('POST', '/v1/code/projects', { body: { name: 'Math', source: { kind: 'empty' } } });
    projectId = res.json<{ id: string }>().id;
  }, 120_000);

  afterAll(async () => {
    await t.close();
    await rm(scratch, { recursive: true, force: true });
  });

  it('lands as the project’s chat: the messages in order, tools by name, the rest as marked plain text', async () => {
    const bundle = await OPENCODE_IMPORT.bundleOf(t.built.services, PROJECT, worktree);
    expect(bundle).toMatchObject({ chats: 1, messages: 4 });
    const principal = await localPrincipal(t.handle.db, new Date());
    const transfer = await applyClaudeTransfer(t.built.services, principal, projectId, parseBundleFiles(bundle.files), {
      analysis: false,
    });
    expect(transfer.status).not.toBe('failed');
    const history = await t.request('GET', `/v1/code/projects/${projectId}/claude-transfers/${transfer.id}/history`);
    expect(history.statusCode, history.body).toBe(200);
    const [chat] = history.json<{ transcripts: ClaudeTranscript[] }>().transcripts;
    expect(chat?.sessionId).toBe('ses_plain');
    const turns = chat?.turns ?? [];
    expect(turns.map((turn) => turn.role)).toEqual(['user', 'assistant', 'user', 'assistant']);
    expect(turns[0]?.text).toBe('fix the failing test\n\n[OpenCode file: spec.md]');
    expect(turns[1]?.tools).toEqual(['shell', 'edit']);
    expect(turns[1]?.text).toBe(
      '[OpenCode subagent]\nThe subagent found the typo in math.ts.\n\nFixed the typo in math.ts.',
    );
    expect(turns[2]?.text).toBe('and the docs?');
    expect(turns[3]?.text).toBe(
      [
        '[OpenCode compacted the conversation; its summary:]\n## Objective\n- Fix the failing math test.',
        '[OpenCode: switched to the model anthropic/claude-opus-5-5]',
        '[OpenCode the answer failed]\nThe account is suspended.',
        '[OpenCode handoff-note]\nA message type OpenCode may add later.',
        'The docs were already right.',
      ].join('\n\n'),
    );
    // Left out as Claude Code's transfer leaves them out; all are in OpenCode's database (negative controls).
    const all = turns.map((turn) => turn.text).join('\n');
    for (const left of [THINKING, 'Plan mode', NOTICE, 'succeeded', 'base64']) expect(all).not.toContain(left);
    const db = new DatabaseSync(dbFile, { readOnly: true });
    const raw = (db.prepare('select group_concat(data) as all_rows from session_message').get() as { all_rows: string })
      .all_rows;
    db.close();
    for (const left of [THINKING, 'Plan mode', NOTICE, 'succeeded']) expect(raw).toContain(left);
  });
});
