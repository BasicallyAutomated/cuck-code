/**
 * OpenCode's folderless "global" chats as projectless chats, on the real server (local SQLite, its routes) with a
 * fixture OpenCode database whose global project holds three chats (one of them empty of words):
 *
 *  - the import sources list the global project as `folderless`, with its chats one by one;
 *  - importing two of the three makes exactly two projectless chats (listed at GET /v1/code/chats, projectless, titled
 *    as OpenCode titled them) and their words are the chat's turns, in order, the tools an answer called named, the
 *    secret in a message removed (the negative control: the fixture's database holds it);
 *  - importing again leaves them (`already`, the same chat ids); a chat with no words is `empty`; a project that is not
 *    the folderless one is refused (negative control).
 */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type {
  CodeSession,
  CursorPage,
  HarnessImportSourceList,
  ImportHarnessChatsResult,
  Message,
} from '../../../src/api/contract/index.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { FIXTURE_PROJECT_ID, FIXTURE_SECRET, makeOpenCodeFixture } from './opencode/testing/fixture.ts';

describe('OpenCode’s folderless chats imported as projectless chats', () => {
  let t: TestServer;
  let root: string;

  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'opencode-folderless-'));
    const fixture = await makeOpenCodeFixture(root);
    const db = new DatabaseSync(path.join(fixture.dataDir, 'opencode.db'));
    const at = Date.UTC(2026, 10, 25, 12, 0, 0);
    const session = db.prepare(
      'insert into session_v2 (id, project_id, parent_id, title, time_created, time_updated, time_archived) values (?, ?, null, ?, ?, ?, null)',
    );
    session.run('ses_tar', 'global', 'How do I untar?', at, at + 3000);
    session.run('ses_regex', 'global', 'A regex question', at, at + 2000);
    session.run('ses_blank', 'global', 'Opened and left', at, at + 1000);
    const message = db.prepare(
      'insert into session_message (id, session_id, type, seq, time_created, time_updated, data) values (?, ?, ?, ?, ?, ?, ?)',
    );
    let seq = 100;
    const say = (id: string, type: string, data: object): void => {
      seq += 1;
      message.run(`gm_${String(seq)}`, id, type, seq, at + seq, at + seq, JSON.stringify(data));
    };
    say('ses_tar', 'user', { text: `How do I untar a file? My key is ${FIXTURE_SECRET}` });
    say('ses_tar', 'assistant', {
      content: [
        { type: 'tool', name: 'bash', id: 'b1', state: {} },
        { type: 'text', text: 'Run tar -xf file.tar.' },
      ],
      finish: 'stop',
    });
    say('ses_tar', 'user', { text: 'And a gzip one?' });
    say('ses_tar', 'assistant', { content: [{ type: 'text', text: 'Use tar -xzf.' }], finish: 'stop' });
    say('ses_regex', 'user', { text: 'Match a digit' });
    say('ses_regex', 'assistant', { content: [{ type: 'text', text: 'Use \\d.' }], finish: 'stop' });
    db.close();
    t = await testServer({ OPENCODE_DATA_DIR: fixture.dataDir });
  }, 120_000);

  afterAll(async () => {
    await t.close();
    await rm(root, { recursive: true, force: true });
  });

  const importChats = (body: Record<string, unknown>) => t.request('POST', '/v1/code/harness-import-chats', { body });
  const chatOf = async (sessionId: string) => {
    const page = await t.request('GET', `/v1/code/sessions/${sessionId}/messages?limit=50`);
    expect(page.statusCode, page.body).toBe(200);
    return page.json<CursorPage<Message>>().data;
  };

  it('lists the global project as folderless, its chats one by one', async () => {
    const res = await t.request('GET', '/v1/code/harness-import-sources');
    expect(res.statusCode, res.body).toBe(200);
    const opencode = res.json<HarnessImportSourceList>().sources.find((source) => source.id === 'opencode');
    const loose = opencode?.projects.find((project) => project.folderless === true);
    expect(loose).toMatchObject({ key: 'global', importable: true, chats: 3 });
    expect(loose?.chatList?.map((chat) => chat.id)).toEqual(['ses_tar', 'ses_regex', 'ses_blank']);
    expect(opencode?.projects.find((project) => project.key === FIXTURE_PROJECT_ID)?.folderless).toBeUndefined();
  });

  it('imports two chats as two projectless chats with their words in order', async () => {
    const res = await importChats({ harness: 'opencode', project: 'global', chats: ['ses_tar', 'ses_regex'] });
    expect(res.statusCode, res.body).toBe(200);
    const done = res.json<ImportHarnessChatsResult>().chats;
    expect(done.map((chat) => [chat.chatId, chat.reason, chat.messages])).toEqual([
      ['ses_tar', null, 4],
      ['ses_regex', null, 2],
    ]);
    const chats = (await t.request('GET', '/v1/code/chats')).json<{ chats: CodeSession[] }>().chats;
    const imported = chats.filter((chat) => done.some((one) => one.sessionId === chat.id));
    expect(imported.map((chat) => chat.title).sort()).toEqual(['A regex question', 'How do I untar?']);
    expect(imported.every((chat) => chat.projectless === true)).toBe(true);
    const tar = done[0]?.sessionId;
    if (tar === null || tar === undefined) throw new Error('the first chat has a session');
    const messages = await chatOf(tar);
    expect(
      messages.map((message) => [
        message.role,
        message.content.split('\n')[0]?.replace(/\[secret:[^\]]+\]/, '[secret]'),
      ]),
    ).toEqual([
      ['user', 'How do I untar a file? My key is [secret]'],
      ['assistant', 'Run tar -xf file.tar.'],
      ['user', 'And a gzip one?'],
      ['assistant', 'Use tar -xzf.'],
    ]);
    expect(messages[1]?.content).toContain('Tools it used: bash');
    expect(JSON.stringify(messages)).not.toContain(FIXTURE_SECRET);
  });

  it('brings a chat in once, leaves an empty one, and refuses a project that is not the folderless one', async () => {
    const again = await importChats({ harness: 'opencode', project: 'global', chats: ['ses_tar', 'ses_blank'] });
    expect(again.statusCode, again.body).toBe(200);
    const [tar, blank] = again.json<ImportHarnessChatsResult>().chats;
    expect(tar).toMatchObject({ chatId: 'ses_tar', reason: 'already' });
    expect(tar?.sessionId).not.toBeNull();
    expect(blank).toMatchObject({ chatId: 'ses_blank', reason: 'empty', sessionId: null });
    const chats = (await t.request('GET', '/v1/code/chats')).json<{ chats: CodeSession[] }>().chats;
    expect(chats.filter((chat) => chat.title === 'How do I untar?')).toHaveLength(1);
    const refused = await importChats({ harness: 'opencode', project: FIXTURE_PROJECT_ID });
    expect(refused.statusCode).toBeGreaterThanOrEqual(400);
  });
});
