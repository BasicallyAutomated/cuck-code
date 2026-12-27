/**
 * OpenCode's older storage (JSON files under `<data>/storage`, no `opencode.db`; ./files-store.ts), as the import
 * reads it. The fixture is laid out as sst/opencode v0.15 keeps it (`project/<id>.json`, `session/<project>/<id>.json`,
 * `message/<session>/<id>.json`, `part/<message>/<id>.json`), made from scratch:
 *  - its projects are found (the global, folderless one left out), each with its top-level chats counted (a subagent's
 *    and an archived one not);
 *  - a chat imports into a transcript the transfer's own check accepts, its messages in order (by id, as OpenCode
 *    lists them, not by file time), each answer's tools by name, the patch and the attached file as marked plain text,
 *    and the reasoning left out (negative control: it is in the part's file).
 */
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ClaudeTranscript } from '../../../../src/api/contract/index.ts';
import type { AppServices } from '../../../core/module.ts';
import { parseBundleFiles } from '../../claude-transfer/bundle.ts';
import { OPENCODE_IMPORT } from './import.ts';

const PROJECT = 'b7c1e0f2a9d84c3e8f6a5b4c3d2e1f0a9b8c7d6e';
const THINKING = 'Thinking about where the bug is.';

let root = '';
let dataDir = '';
let worktree = '';
let services: AppServices;

async function put(relative: string, data: object): Promise<void> {
  const file = path.join(dataDir, 'storage', ...relative.split('/'));
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, JSON.stringify(data));
}

beforeAll(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'opencode-files-'));
  dataDir = path.join(root, 'opencode');
  worktree = path.join(root, 'calc');
  await mkdir(worktree, { recursive: true });
  await writeFile(path.join(worktree, 'AGENTS.md'), '# calc\n');
  const at = Date.UTC(2026, 8, 1, 10, 0, 0);
  await put(`project/${PROJECT}.json`, { id: PROJECT, worktree, vcs: 'git', time: { created: at } });
  await put('project/global.json', { id: 'global', worktree: '/', time: { created: at } });
  const session = (id: string, extra: object, updated: number) =>
    put(`session/${PROJECT}/${id}.json`, {
      id,
      projectID: PROJECT,
      directory: worktree,
      title: id,
      version: '0.15.0',
      time: { created: at, updated },
      ...extra,
    });
  await session('ses_100older', {}, at + 1_000);
  await session('ses_200newer', {}, at + 9_000);
  await session('ses_300sub', { parentID: 'ses_200newer' }, at + 9_500);
  await session('ses_400gone', { time: { created: at, updated: at + 9_900, archived: at + 9_901 } }, at);
  const message = (session: string, id: string, role: string, created: number) =>
    put(`message/${session}/${id}.json`, { id, sessionID: session, role, time: { created } });
  const part = (msg: string, id: string, data: object) =>
    put(`part/${msg}/${id}.json`, { id, sessionID: 'ses_200newer', messageID: msg, ...data });
  // Written out of order: the reader goes by id, as OpenCode does.
  await message('ses_200newer', 'msg_0003', 'user', at + 3);
  await message('ses_200newer', 'msg_0001', 'user', at + 1);
  await message('ses_200newer', 'msg_0002', 'assistant', at + 2);
  await message('ses_200newer', 'msg_0004', 'assistant', at + 4);
  await part('msg_0001', 'prt_0001', { type: 'text', text: 'the sum is wrong' });
  await part('msg_0001', 'prt_0002', { type: 'file', mime: 'text/plain', filename: 'sum.ts', url: 'file:///x/sum.ts' });
  await part('msg_0002', 'prt_0001', { type: 'step-start' });
  await part('msg_0002', 'prt_0002', { type: 'reasoning', text: THINKING, time: { start: at } });
  await part('msg_0002', 'prt_0003', { type: 'tool', callID: 'c1', tool: 'read', state: { status: 'completed' } });
  await part('msg_0002', 'prt_0004', { type: 'text', text: 'It adds one too many.' });
  await part('msg_0002', 'prt_0005', { type: 'patch', hash: 'abc', files: [path.join(worktree, 'sum.ts')] });
  await part('msg_0002', 'prt_0006', { type: 'step-finish', cost: 0, tokens: {} });
  await part('msg_0003', 'prt_0001', { type: 'text', text: 'thanks, add a test' });
  await part('msg_0004', 'prt_0001', { type: 'tool', callID: 'c2', tool: 'write', state: { status: 'completed' } });
  await part('msg_0004', 'prt_0002', { type: 'text', text: 'Added sum.test.ts.' });
  await message('ses_100older', 'msg_0900', 'user', at);
  await put('part/msg_0900/prt_0009.json', { id: 'prt_0009', type: 'text', text: 'hello' });
  services = {
    config: { OPENCODE_DATA_DIR: dataDir },
    now: () => new Date('2026-12-01T12:00:00Z'),
  } as unknown as AppServices;
});

afterAll(async () => {
  await rm(root, { recursive: true, force: true });
});

describe('OpenCode’s older JSON storage', () => {
  it('finds its projects and counts their top-level chats', async () => {
    const found = await OPENCODE_IMPORT.discover(services);
    expect(found.availability).toEqual({ state: 'available' });
    expect(found.projects).toEqual([
      expect.objectContaining({ key: PROJECT, path: worktree, name: 'calc', chats: 2, importable: true }),
    ]);
    await expect(OPENCODE_IMPORT.folderOf(services, PROJECT)).resolves.toBe(worktree);
  });

  it('imports a chat with its messages in order', async () => {
    const bundle = await OPENCODE_IMPORT.bundleOf(services, PROJECT, worktree);
    expect(bundle).toMatchObject({ chats: 2, instructionFiles: 1 });
    const checked = parseBundleFiles(bundle.files);
    const chat = JSON.parse(checked.files.get('transcripts/ses_200newer.json') ?? '{}') as ClaudeTranscript;
    expect(chat.turns.map((turn) => [turn.role, turn.text, turn.tools])).toEqual([
      ['user', 'the sum is wrong\n\n[OpenCode file: sum.ts]', []],
      ['assistant', `It adds one too many.\n\n[OpenCode changed files]\n${path.join(worktree, 'sum.ts')}`, ['read']],
      ['user', 'thanks, add a test', []],
      ['assistant', 'Added sum.test.ts.', ['write']],
    ]);
    expect(JSON.stringify(chat)).not.toContain(THINKING);
    const raw = await readFile(path.join(dataDir, 'storage', 'part', 'msg_0002', 'prt_0002.json'), 'utf8');
    expect(raw).toContain(THINKING);
  });
});
