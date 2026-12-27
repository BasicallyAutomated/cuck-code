/**
 * The engine's half of the Nested-game-shaped transfer (D12–D14; the CLI's half is packages/cli/test/transfer-nested-game.test.ts),
 * in LOCAL mode over the same FIXTURE (packages/cli/test/fixtures/nested-game.ts; never the real folders or ~/.claude):
 * the CLI's folder import zip (the last commit's files plus the repository's git bundle) goes through the real import
 * route, then the bundle through the real transfer route. After it:
 *
 *  - the canonical repository has every commit (history kept), `main` at the real HEAD, its tag, and
 *    `claude-transfer/uncommitted` holding the 3 uncommitted files on top; no RawAssets/, no bundle file in the project;
 *  - the parent's CLAUDE.md is a rules file marked as inherited, with its Don'ts past the 160k cut still in it;
 *  - the parent's picked chats and note came across, the excluded note did not;
 *  - the variant whose history held a token lands as ONE commit with HEAD's tree, nothing of the token anywhere.
 *
 * Negative control: the same zip without the bundle (the old folder import) gives one "Imported" commit and no
 * uncommitted branch, which the history assertions refuse.
 */
import { readdir, readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  CLAUDE_TRANSFER_DEFAULT_BOUNDS,
  CLAUDE_TRANSFER_UNCOMMITTED_BRANCH,
  type ClaudeHistory,
  type ClaudeTransfer,
  type CodeImportJob,
  type SharedMemoryPage,
} from '../../../src/api/contract/index.ts';
import { exportClaudeTransfer, type ExportedBundle } from '../../../packages/cli/src/transfer/export.ts';
import { zipFolder } from '../../../packages/cli/src/transfer/project.ts';
import {
  FAKE_TOKEN,
  gitIn,
  makeNestedGame,
  PAST_THE_CUT,
  SESSION_IN,
  SESSION_TOOLS,
  type NestedGameFixture,
} from '../../../packages/cli/test/fixtures/nested-game.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { LOCAL_MODULES } from '../index.ts';
import { folderOfProject } from '../project-folders/folder.ts';

const TOKEN = 'local-nested-game-transfer-token-0123456789abcdef';
const CHUNK = 1024 * 1024;
const NOW = new Date('2026-11-21T12:00:00Z');

describe('the Nested-game-shaped transfer, on the engine (D12–D14)', () => {
  let f: NestedGameFixture;
  let secret: NestedGameFixture;
  let t: TestServer;
  let bundle: ExportedBundle;
  let canonical = '';
  let headOnly = '';
  let plain = '';
  let transfer: ClaudeTransfer;
  let projectId = '';

  const request = (method: string, url: string, body?: unknown) =>
    t.request(method, url, { token: TOKEN, ...(body === undefined ? {} : { body }) });
  async function call<T>(method: string, url: string, body?: unknown): Promise<T> {
    const response = await request(method, url, body);
    expect(response.statusCode, response.body).toBe(200);
    return response.json<T>();
  }
  async function upload(bytes: Uint8Array, name: string): Promise<string> {
    const { uploadId } = await call<{ uploadId: string }>('POST', '/v1/uploads', {
      name,
      mimeType: 'application/zip',
      sizeBytes: bytes.length,
    });
    for (let index = 0, offset = 0; offset < bytes.length; index += 1, offset += CHUNK) {
      const chunk = await t.request('PUT', `/v1/uploads/${uploadId}/chunks/${String(index)}`, {
        token: TOKEN,
        body: bytes.subarray(offset, offset + CHUNK),
      });
      expect(chunk.statusCode, chunk.body).toBe(204);
    }
    expect((await request('POST', `/v1/uploads/${uploadId}/complete`)).statusCode).toBe(200);
    return uploadId;
  }
  /** Imports a zip as a new project through the real route; answers the project's folder and id. */
  async function importZip(zip: Buffer, name: string): Promise<{ readonly dir: string; readonly id: string }> {
    const job = await call<CodeImportJob>('POST', '/v1/code/imports', {
      projects: [{ name, source: { kind: 'zip', uploadId: await upload(zip, `${name}.zip`) }, analysis: false }],
    });
    await t.runJobs();
    const done = await call<CodeImportJob>('GET', `/v1/code/imports/${job.id}`);
    expect(done.status, JSON.stringify(done.items)).toBe('done');
    const id = done.items[0]?.projectId ?? '';
    const dir = await folderOfProject(t.built.services, id);
    if (dir === null) throw new Error('no project folder');
    return { dir, id };
  }

  const exportOf = (fixture: NestedGameFixture, extra: Record<string, unknown> = {}) =>
    exportClaudeTransfer({
      projectPath: fixture.nested,
      claudeHome: fixture.claudeHome,
      claudeDirShown: '<fixture>',
      bounds: CLAUDE_TRANSFER_DEFAULT_BOUNDS,
      userInstructions: false,
      home: fixture.home,
      exporter: 'test',
      now: () => NOW,
      ...extra,
    });

  beforeAll(async () => {
    f = await makeNestedGame();
    secret = await makeNestedGame({ secret: true });
    t = await testServer(
      {
        LOCAL_TOKEN: TOKEN,
        PROJECTS_ROOT: path.join(f.base, 'projects-root'),
        UPLOAD_CHUNK_BYTES: String(CHUNK),
        UPLOAD_MAX_BYTES: String(64 * 1024 * 1024),
      },
      LOCAL_MODULES,
    );
    bundle = await exportOf(f, { parent: 'all', exclude: ['scratch_*'] });
    const imported = await importZip((await zipFolder(f.nested, bundle.git?.bundle ?? null)).zip, 'Nested Game');
    canonical = imported.dir;
    projectId = imported.id;
    const response = await request('POST', `/v1/code/projects/${projectId}/claude-transfers`, {
      uploadId: await upload(bundle.zip, 'claude-transfer.zip'),
    });
    expect(response.statusCode, response.body).toBe(200);
    transfer = response.json<ClaudeTransfer>();
    const secretBundle = await exportOf(secret);
    headOnly = (await importZip((await zipFolder(secret.nested, secretBundle.git?.bundle ?? null)).zip, 'Secret')).dir;
    plain = (await importZip((await zipFolder(f.nested, null)).zip, 'Plain')).dir;
  }, 240_000);

  afterAll(async () => {
    await t.close();
    await rm(f.base, { recursive: true, force: true });
    await rm(secret.base, { recursive: true, force: true });
  });

  it('lands the real history: every commit, main at HEAD, the tag, the uncommitted work on its branch', async () => {
    expect(gitIn(canonical, 'symbolic-ref', '--short', 'HEAD').trim()).toBe('main');
    expect(gitIn(canonical, 'rev-parse', 'main').trim()).toBe(f.commits.at(-1));
    expect(gitIn(canonical, 'rev-list', '--count', 'main').trim()).toBe(String(f.commits.length));
    expect(gitIn(canonical, 'tag').trim()).toBe('v0.5');
    const uncommitted = `refs/heads/${CLAUDE_TRANSFER_UNCOMMITTED_BRANCH}`;
    expect(gitIn(canonical, 'rev-parse', `${uncommitted}^`).trim()).toBe(f.commits.at(-1));
    expect(gitIn(canonical, 'diff', '--name-only', 'main', uncommitted).trim().split('\n').sort()).toEqual(
      ['docs/HANDOFF.md', 'games/dir with space/level 1.txt', 'src/arena.ts'].sort(),
    );
    // The working tree is the last commit's, clean; the bundle and the gitignored data never landed.
    expect(gitIn(canonical, 'status', '--porcelain', '--untracked-files=no').trim()).toBe('');
    const top = await readdir(canonical);
    expect(top).not.toContain('RawAssets');
    expect(top).not.toContain('.cuck-import');
    const project = await call<{ branch: string | null }>('GET', `/v1/code/projects/${projectId}`);
    expect(project.branch).toBe('main');
  });

  it('writes the parent CLAUDE.md as a rules file marked as inherited, whole', async () => {
    expect(transfer.status, JSON.stringify(transfer.warnings)).toBe('done');
    const rules = path.join(canonical, ...t.built.services.config.APP_FOLDER.split('/'), 'rules', 'claude');
    const text = await readFile(path.join(rules, 'inherited-4.md'), 'utf8');
    expect(text.startsWith(`<!-- Inherited from Claude Code: ${path.join(f.parent, 'CLAUDE.md')}`)).toBe(true);
    expect(text).toContain(PAST_THE_CUT);
    expect(text.length).toBeGreaterThan(160_000);
    expect(transfer.applied?.rules.written).toBeGreaterThanOrEqual(1);
  });

  it('brings the picked parent chats and note, never the excluded one', async () => {
    const history = await call<ClaudeHistory>(
      'GET',
      `/v1/code/projects/${projectId}/claude-transfers/${transfer.id}/history`,
    );
    expect(history.transcripts.map((one) => one.sessionId).sort()).toEqual([SESSION_IN, SESSION_TOOLS].sort());
    expect(history.transcripts.every((one) => one.source?.kind === 'parent')).toBe(true);
    const page = await call<SharedMemoryPage>('GET', '/v1/memory/items?limit=100');
    const texts = page.memories.map((note) => note.text).join('\n');
    expect(texts).toContain('Nested game notes');
    expect(texts).not.toContain('try fog in the arena');
  });

  it('lands the history-with-a-token variant as one commit of HEAD, the token nowhere', () => {
    expect(gitIn(headOnly, 'rev-list', '--count', 'main').trim()).toBe('1');
    expect(gitIn(headOnly, 'rev-parse', 'main^{tree}').trim()).toBe(
      gitIn(secret.nested, 'rev-parse', 'HEAD^{tree}').trim(),
    );
    const everything = gitIn(headOnly, 'log', '--all', '-p');
    expect(everything).not.toContain(FAKE_TOKEN);
    expect(everything).not.toContain('config/keys.txt');
  });

  it('negative control: without the bundle (the old folder import) there is no history and no uncommitted branch', () => {
    expect(gitIn(plain, 'rev-list', '--count', '--all').trim()).toBe('1');
    expect(gitIn(plain, 'branch', '--format=%(refname:short)').trim()).toBe('main');
    expect(gitIn(plain, 'rev-parse', 'main').trim()).not.toBe(f.commits.at(-1));
  });
});
