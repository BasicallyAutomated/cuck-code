/**
 * Codex as an import source, on a fixture Codex folder (a CODEX_HOME as Codex leaves it: the rollout the real codex
 * 0.171.0 wrote, moved to this test's project folder, another project's rollout, its config with credentials in it,
 * the person's own AGENTS.md, and an auth.json that must never be read), applied through the Claude Code transfer's
 * own writer on the real server:
 *
 *  - discover lists each folder Codex worked in as a project, with its chats, instructions and config;
 *  - `folderOf` answers only a folder Codex's own rollouts name (a made-up path is refused: the negative control);
 *  - the bundle passes the transfer's own checks, holds this project's chat and not the other's, AGENTS.override.md and
 *    the config's fallback file as rules, and the config without a credential (nor anything of auth.json);
 *  - applied, it lands as read-only history, rules and a memory note, and the project's index is queued.
 */
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ClaudeTranscript } from '../../../../src/api/contract/index.ts';
import { transaction } from '../../../core/db/tenancy.ts';
import { testServer, type TestServer } from '../../../test/harness.ts';
import { localPrincipal } from '../../auth/local.ts';
import { applyClaudeTransfer } from '../../claude-transfer/apply.ts';
import { parseBundleFiles } from '../../claude-transfer/bundle.ts';
import { openForCode } from '../../code/workspace.ts';
import { ImportRefusal } from '../../imports/refusal.ts';
import { configWithoutCredentials } from './bundle.ts';
import { CODEX_IMPORT, setPlainCodexHome } from './import.ts';

const FIXTURE = new URL('../../engines/testing/codex/rollout-0.171.0.jsonl', import.meta.url);
const THREAD = '01a229b6-afaf-7cb2-a912-84b346d930fa';
const OTHER_THREAD = '01a229c0-0000-7000-8000-000000000001';
/** Credential-shaped values, built from parts so no scanner mistakes the test for a leak. */
const MCP_TOKEN = ['ghp', 'R8c2Lq9VxTn4Kp7Ws3Hd5Fj1Mz6Bg0Ya2Ue'].join('_');
const AUTH_TOKEN = ['eyJhbGciOiJSUzI1NiJ9', 'eyJzdWIiOiJ0ZXN0In0', 'c2lnbmF0dXJl'].join('.');

describe('Codex as an import source', () => {
  let t: TestServer;
  let scratch: string;
  let home: string;
  let codeDir: string;
  let otherDir: string;
  let projectId: string;
  let projectDir: string;

  beforeAll(async () => {
    scratch = await mkdtemp(path.join(tmpdir(), 'codex-import-'));
    home = path.join(scratch, '.codex');
    codeDir = path.join(scratch, 'work', 'shop');
    otherDir = path.join(scratch, 'work', 'other');
    await mkdir(path.join(codeDir, '.git'), { recursive: true });
    await mkdir(path.join(codeDir, 'src'), { recursive: true });
    await mkdir(otherDir, { recursive: true });
    const files: Record<string, string> = {
      'AGENTS.md': '# Shop\n\nRun `pnpm test` before you finish.\n',
      'src/AGENTS.md': 'Keep the API pure.\n',
      'AGENTS.override.md': 'For now: no new dependencies.\n',
      'TEAM.md': 'The team reviews on Fridays.\n',
    };
    for (const [file, text] of Object.entries(files)) await writeFile(path.join(codeDir, ...file.split('/')), text);
    // Codex's own folder: the real rollout (its chat ran in the shop's src folder), another project's, config, auth.
    const day = path.join(home, 'sessions', '2026', '11', '29');
    await mkdir(day, { recursive: true });
    const real = (await readFile(FIXTURE, 'utf8')).replaceAll('/home/person/project', path.join(codeDir, 'src'));
    await writeFile(path.join(day, `rollout-2026-11-29T17-49-28-${THREAD}.jsonl`), real);
    const other = [
      JSON.stringify({
        timestamp: '2026-11-28T10:00:00Z',
        type: 'session_meta',
        payload: { id: OTHER_THREAD, cwd: otherDir },
      }),
      JSON.stringify({
        timestamp: '2026-11-28T10:00:01Z',
        type: 'response_item',
        payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'the other project’s chat' }] },
      }),
      JSON.stringify({ timestamp: '2026-11-28T10:00:02Z', type: 'event_msg', payload: { type: 'task_complete' } }),
    ].join('\n');
    await writeFile(path.join(day, `rollout-2026-11-28T10-00-00-${OTHER_THREAD}.jsonl`), `${other}\n`);
    await writeFile(
      path.join(home, 'config.toml'),
      [
        'model = "gpt-6.2-sol"',
        'approval_policy = "on-request"',
        'project_doc_fallback_filenames = ["TEAM.md"]',
        '',
        '[mcp_servers.docs]',
        'command = "npx"',
        'args = ["-y", "docs-mcp"]',
        `env = { DOCS_TOKEN = "${MCP_TOKEN}" }`,
        '',
        '[mcp_servers.search.env]',
        `SEARCH_KEY = "${MCP_TOKEN}"`,
        '',
      ].join('\n'),
    );
    await writeFile(path.join(home, 'AGENTS.md'), 'Always answer in British English.\n');
    await writeFile(path.join(home, 'auth.json'), JSON.stringify({ tokens: { access_token: AUTH_TOKEN } }));
    setPlainCodexHome(home);
    t = await testServer({ PROJECTS_ROOT: path.join(scratch, 'projects') });
    const res = await t.request('POST', '/v1/code/projects', { body: { name: 'Shop', source: { kind: 'empty' } } });
    projectId = res.json<{ id: string }>().id;
    const principal = await localPrincipal(t.handle.db, new Date());
    projectDir = (
      await transaction(t.built.services.db, (db) => openForCode(db, t.built.services, principal, projectId, 'work'))
    ).dir;
    // The import copied the shop's files into the project (the harness source's first half).
    for (const [file, text] of Object.entries(files)) {
      await mkdir(path.dirname(path.join(projectDir, ...file.split('/'))), { recursive: true });
      await writeFile(path.join(projectDir, ...file.split('/')), text);
    }
  }, 120_000);

  afterAll(async () => {
    setPlainCodexHome(null);
    await t.close();
    await rm(scratch, { recursive: true, force: true });
  });

  it('lists each folder Codex worked in as a project', async () => {
    const found = await CODEX_IMPORT.discover(t.built.services);
    expect(found.availability).toEqual({ state: 'available' });
    expect(found.storage).toBe(home);
    const shop = found.projects.find((project) => project.key === codeDir);
    expect(shop).toMatchObject({ name: 'shop', chats: 1, importable: true, configFiles: ['config.toml'] });
    expect(shop?.instructionFiles).toEqual(['AGENTS.md', 'src/AGENTS.md', 'AGENTS.override.md', 'TEAM.md']);
    expect(found.projects.find((project) => project.key === otherDir)?.chats).toBe(1);
  });

  it('answers only a folder Codex’s own rollouts name (negative control: a made-up path)', async () => {
    expect(await CODEX_IMPORT.folderOf(t.built.services, codeDir)).toBe(codeDir);
    await expect(CODEX_IMPORT.folderOf(t.built.services, '/etc')).rejects.toBeInstanceOf(ImportRefusal);
    await expect(CODEX_IMPORT.folderOf(t.built.services, path.join(codeDir, 'src'))).rejects.toBeInstanceOf(
      ImportRefusal,
    );
  });

  it('bundles this project’s chat, instructions and config, with no credential in it', async () => {
    const bundle = await CODEX_IMPORT.bundleOf(t.built.services, codeDir, projectDir);
    const checked = parseBundleFiles(bundle.files);
    expect(bundle).toMatchObject({ chats: 1, instructionFiles: 4, configFiles: 1 });
    const transcript = JSON.parse(checked.files.get(`transcripts/${THREAD}.json`) ?? '{}') as ClaudeTranscript;
    expect(transcript.turns.filter((turn) => turn.role === 'user').map((turn) => turn.text)).toEqual([
      'hello there',
      'RUN it',
      'and again',
    ]);
    expect(transcript.turns.find((turn) => turn.role === 'assistant' && turn.tools.includes('shell'))).toBeDefined();
    expect([...checked.files.keys()].some((name) => name.includes(OTHER_THREAD))).toBe(false);
    expect(checked.files.has('instructions/project/.claude/rules/codex/AGENTS.override.md')).toBe(true);
    expect(checked.files.has('instructions/project/.claude/rules/codex/TEAM.md')).toBe(true);
    expect(checked.files.get('instructions/user/CLAUDE.md')).toContain('British English');
    const config = checked.files.get('memory/codex-config.md') ?? '';
    expect(config).toContain('gpt-6.2-sol');
    expect(config).toContain('[mcp_servers.docs]');
    const everything = [...checked.files.values()].join('\n');
    expect(everything).not.toContain(MCP_TOKEN);
    expect(everything).not.toContain(AUTH_TOKEN);
    // Negative control: the config as Codex wrote it does hold the token the bundle left out.
    expect(await readFile(path.join(home, 'config.toml'), 'utf8')).toContain(MCP_TOKEN);
    expect(configWithoutCredentials(`[x.env]\nA = "${MCP_TOKEN}"`)).not.toContain(MCP_TOKEN);
  });

  it('applies as history, rules and a memory note, indexed like a Claude Code transfer', async () => {
    const bundle = await CODEX_IMPORT.bundleOf(t.built.services, codeDir, projectDir);
    const principal = await localPrincipal(t.handle.db, new Date());
    const transfer = await applyClaudeTransfer(t.built.services, principal, projectId, parseBundleFiles(bundle.files), {
      analysis: false,
    });
    expect(transfer.status).not.toBe('failed');
    expect(transfer.counts.transcripts).toBe(1);
    expect(transfer.applied?.transcripts).toEqual({ sessions: 1, turns: 6 });
    expect(transfer.applied?.rules.written).toBe(2);
    expect(transfer.applied?.memoryNotes.created).toBeGreaterThanOrEqual(1);
    // The user's own AGENTS.md is applied only when they ask for it.
    expect(transfer.applied?.userRule).toBe('skipped');
    const history = await t.request('GET', `/v1/code/projects/${projectId}/claude-transfers/${transfer.id}/history`);
    expect(history.statusCode, history.body).toBe(200);
    const transcripts = history.json<{ transcripts: ClaudeTranscript[] }>().transcripts;
    expect(transcripts.map((one) => one.sessionId)).toEqual([THREAD]);
  });
});
