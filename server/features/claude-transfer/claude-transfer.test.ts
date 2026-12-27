/**
 * Transfer from Claude Code in LOCAL mode (SQLite, the app's one person), through the real routes and the chunked
 * uploads, with the SYNTHETIC fixture's bundle (tests/unit/claude-transfer/fixture.ts: made-up content only):
 *
 *  - each mapping lands where the contract says: memory notes (kind and anchor by type, the planted secret absent),
 *    the nested CLAUDE.md kept in place (never copied into rules), the plan as a knowledge document and the project's `plan`, the ledger as a
 *    progress-board file with its in-progress lines marked, the workflow run as a handoff record and the `handoff`
 *    document, the transcripts as read-only history, the repo's docs and source as knowledge-base passages;
 *  - applying the same bundle again creates nothing (one transfer row, every note `unchanged`, no new document
 *    version); a changed memory file is the one new note;
 *  - "Continue from Claude Code" starts a session whose starting context holds the takeover's sections, in order, and
 *    a session started the normal way does not (the negative control);
 *  - a bundle failing its checks is refused with a message saying why, and nothing is written.
 */
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  CLAUDE_TRANSFER_PATHS,
  type ClaudeHandoffList,
  type ClaudeHistory,
  type ClaudeTransfer,
  type ClaudeTransferList,
  type CodeStartingContext,
  type ContinueFromClaudeResult,
  type KnowledgeIndexStatus,
  type ProgressView,
  type ProjectDocumentDetail,
  type SharedMemoryPage,
} from '../../../src/api/contract/index.ts';
import {
  buildFakeBundle,
  bundleZip,
  fakeRepoFiles,
  PLANTED_MARKER,
  PLANTED_TOKEN,
  writeFiles,
  type FakeBundle,
} from '../../../tests/unit/claude-transfer/fixture.ts';
import { makeZip } from '../../../tests/unit/imports/fixtures.ts';
import { transaction } from '../../core/db/tenancy.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { localPrincipal } from '../auth/local.ts';
import { openForCode } from '../code/workspace.ts';
import { LOCAL_MODULES } from '../index.ts';
import { withFromClaude } from '../imports/report/from-claude.ts';
import { claudeTransferDb } from './repo.ts';
import { takeoverSections } from './takeover.ts';

const TOKEN = 'local-claude-transfer-token-0123456789abcdef';
const CHUNK = 1024 * 1024;
const sha = (text: string) => createHash('sha256').update(text).digest('hex');

/** The bundle with some files changed (or added), its manifest's list and checksums made right again. */
function rebundle(bundle: FakeBundle, changes: Readonly<Record<string, string>>): FakeBundle {
  const files = Object.fromEntries(
    Object.entries({ ...bundle.files, ...changes }).filter(([name]) => name !== CLAUDE_TRANSFER_PATHS.manifest),
  );
  const manifest = {
    ...bundle.manifest,
    files: Object.keys(files)
      .sort()
      .map((name) => ({ path: name, bytes: Buffer.byteLength(files[name] ?? ''), sha256: sha(files[name] ?? '') })),
  };
  return { manifest, files: { ...files, [CLAUDE_TRANSFER_PATHS.manifest]: `${JSON.stringify(manifest, null, 2)}\n` } };
}

describe('transfer from Claude Code (local mode, sqlite)', () => {
  let t: TestServer;
  let root: string;
  let projectId = '';
  let dir = '';
  const bundle = buildFakeBundle();
  const config = () => t.built.services.config;

  const request = (method: string, url: string, body?: unknown) =>
    t.request(method, url, { token: TOKEN, ...(body === undefined ? {} : { body }) });
  async function call<T>(method: string, url: string, body?: unknown, status = 200): Promise<T> {
    const response = await request(method, url, body);
    expect(response.statusCode, response.body).toBe(status);
    return response.json<T>();
  }
  async function upload(bytes: Uint8Array): Promise<string> {
    const { uploadId } = await call<{ uploadId: string }>('POST', '/v1/uploads', {
      name: 'claude-transfer.zip',
      mimeType: 'application/zip',
      sizeBytes: bytes.length,
    });
    for (let index = 0, offset = 0; offset < bytes.length; index += 1, offset += CHUNK) {
      const put = await t.request('PUT', `/v1/uploads/${uploadId}/chunks/${String(index)}`, {
        token: TOKEN,
        body: bytes.subarray(offset, offset + CHUNK),
      });
      expect(put.statusCode, put.body).toBe(204);
    }
    expect((await request('POST', `/v1/uploads/${uploadId}/complete`)).statusCode).toBe(200);
    return uploadId;
  }
  const transferUrl = () => `/v1/code/projects/${projectId}/claude-transfers`;
  const transfer = async (zip: Uint8Array, extra: Record<string, unknown> = {}) =>
    request('POST', transferUrl(), { uploadId: await upload(zip), ...extra });
  const memories = () =>
    call<SharedMemoryPage>('GET', `/v1/memory/items?limit=100`).then((page) =>
      page.memories.filter((m) => m.status !== 'forgotten'),
    );
  const read = (relative: string) => readFile(path.join(dir, ...relative.split('/')), 'utf8');

  let first: ClaudeTransfer;
  let indexedFiles = 0;

  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'cc-claude-transfer-'));
    t = await testServer(
      {
        LOCAL_TOKEN: TOKEN,
        PROJECTS_ROOT: root,
        UPLOAD_CHUNK_BYTES: String(CHUNK),
        UPLOAD_MAX_BYTES: String(64 * 1024 * 1024),
      },
      LOCAL_MODULES,
    );
    projectId = (await call<{ id: string }>('POST', '/v1/code/projects', { name: 'Acme', source: { kind: 'empty' } }))
      .id;
    const principal = await localPrincipal(t.handle.db, new Date());
    dir = (
      await transaction(t.built.services.db, (db) => openForCode(db, t.built.services, principal, projectId, 'work'))
    ).dir;
    await writeFiles(dir, fakeRepoFiles());
    const response = await transfer(bundleZip(bundle));
    expect(response.statusCode, response.body).toBe(200);
    first = response.json<ClaudeTransfer>();
  }, 120_000);
  afterAll(async () => {
    await t.close();
    await rm(root, { recursive: true, force: true });
  });

  it('applies every part with no AI and says what it wrote', async () => {
    expect(first.status).toBe('done');
    expect(first.warnings).toEqual([]);
    expect(first.source).toEqual(bundle.manifest.source);
    expect(first.applied).toMatchObject({
      memoryNotes: { created: 4, unchanged: 0, review: 0, refused: 0 },
      memoryDocuments: 5,
      rules: { written: 0, alreadyRead: 2 },
      userRule: 'skipped',
      planDocuments: 1,
      projectPlan: true,
      ledgerFile: `${config().PROJECT_FOLDER}/plans/claude-widget-rollout.ledger.md`,
      ledger: { done: 3, inProgress: 2, open: 3 },
      handoffs: 1,
      transcripts: { sessions: 2, turns: 6 },
    });
    // The project index is queued, never walked inside the transfer: its jobs index every tracked file.
    expect(first.applied?.knowledge?.embedded).toBe(false);
    await t.runJobs();
    const index = await call<KnowledgeIndexStatus>('GET', `/v1/code/projects/${projectId}/knowledge-index`);
    expect(index.files.indexed).toBeGreaterThanOrEqual(5);
    expect(index.status).toBe('idle');
    indexedFiles = index.files.indexed;
  });

  it('memory files become notes, by type; the full files are kept; the planted secret is nowhere', async () => {
    const notes = await memories();
    expect(notes).toHaveLength(4);
    const byName = (name: string) => notes.find((note) => note.text.startsWith(name));
    expect(byName('Owner role')).toMatchObject({ kind: 'preference', anchor: { kind: 'person' } });
    expect(byName('Tests first')).toMatchObject({ kind: 'procedure', anchor: { kind: 'project', id: projectId } });
    expect(byName('Widget rollout')?.text).toContain('[[feedback_tests_first]]');
    expect(byName('Staging host')).toMatchObject({ kind: 'fact' });
    expect(notes.some((note) => note.text.includes('MEMORY'))).toBe(false);
    expect(JSON.stringify(notes)).not.toContain(PLANTED_TOKEN);
    const kept = await read(`${config().PROJECT_FOLDER}/knowledge/claude/memory/feedback_tests_first.md`);
    expect(kept).toContain(PLANTED_MARKER);
    expect(kept).not.toContain(PLANTED_TOKEN);
  });

  it('the nested CLAUDE.md the project holds stays in place (it loads by folder); nothing is copied into rules', async () => {
    expect(await read('src/api/CLAUDE.md')).toContain('Every route validates its body with zod.');
    await expect(read(`${config().APP_FOLDER}/rules/claude/src__api.md`)).rejects.toThrow();
    await expect(read(`${config().APP_FOLDER}/rules/claude/root.md`)).rejects.toThrow();
  });

  it('the plan is a knowledge document and the project plan; the ledger reaches the progress board', async () => {
    expect(await read(`${config().PROJECT_FOLDER}/knowledge/claude/plans/widget-rollout.md`)).toContain(
      '# Widget rollout',
    );
    const plan = await call<ProjectDocumentDetail>('GET', `/v1/code/projects/${projectId}/documents/plan`);
    expect(plan.current?.body).toContain('## R1: Backend');
    const ledger = await read(first.applied?.ledgerFile ?? '');
    expect(ledger).toContain('- [x] **R1.1** The model');
    expect(ledger).toMatch(/- \[ \] \*\*R1\.2\*\* The API \(in progress\)\n {2}- partial \(from Claude Code\)/);
    expect(ledger).not.toContain('W1.1');
    const progress = await call<ProgressView>('GET', `/v1/code/projects/${projectId}/progress`);
    expect(progress.plans.map((one) => one.path)).toContain(first.applied?.ledgerFile);
  });

  it('the workflow run is a handoff record and the handoff document; transcripts are history', async () => {
    const { handoffs } = await call<ClaudeHandoffList>('GET', `${transferUrl()}/${first.id}/handoffs`);
    expect(handoffs).toHaveLength(1);
    expect(handoffs[0]).toMatchObject({
      state: 'was_running',
      finished: [{ label: 'api:list', result: 'list and get routes added; tests green' }],
      wasRunning: [{ label: 'api:create' }],
      neverStarted: [{ label: 'api:docs' }],
    });
    const doc = await call<ProjectDocumentDetail>('GET', `/v1/code/projects/${projectId}/documents/handoff`);
    expect(doc.current?.body).toContain('Nothing that was running in Claude Code is running here.');
    const history = await call<ClaudeHistory>('GET', `${transferUrl()}/${first.id}/history`);
    expect(history.transcripts.map((item) => item.turns.length).sort()).toEqual([2, 4]);
    expect(JSON.stringify(history)).not.toContain(PLANTED_TOKEN);
  });

  it('a second transfer of the same bundle updates the one row and creates nothing', async () => {
    const before = await call<ProjectDocumentDetail>('GET', `/v1/code/projects/${projectId}/documents/plan`);
    const response = await transfer(bundleZip(bundle));
    expect(response.statusCode, response.body).toBe(200);
    const again = response.json<ClaudeTransfer>();
    expect(again.id).toBe(first.id);
    expect(again.applied).toMatchObject({
      memoryNotes: { created: 0, unchanged: 4, review: 0, refused: 0 },
      projectPlan: false,
      handoffs: 1,
    });
    // A re-transfer re-queues the index; nothing changed, so it holds the same files.
    expect(again.applied?.knowledge?.documents).toBe(indexedFiles);
    expect((await call<ClaudeTransferList>('GET', transferUrl())).transfers).toHaveLength(1);
    expect(await memories()).toHaveLength(4);
    const after = await call<ProjectDocumentDetail>('GET', `/v1/code/projects/${projectId}/documents/plan`);
    expect(after.versions).toHaveLength(before.versions.length);
    const runs = await claudeTransferDb(t.built.services.db)
      .selectFrom('claude_transfer_handoffs')
      .selectAll()
      .execute();
    expect(runs).toHaveLength(1);
  });

  it('a re-export of the same state (only its export time newer) writes no new handoff version', async () => {
    const before = await call<ProjectDocumentDetail>('GET', `/v1/code/projects/${projectId}/documents/handoff`);
    const later = rebundle({ ...bundle, manifest: { ...bundle.manifest, exportedAt: '2026-11-20T09:00:00.000Z' } }, {});
    const response = await transfer(bundleZip(later));
    expect(response.statusCode, response.body).toBe(200);
    const after = await call<ProjectDocumentDetail>('GET', `/v1/code/projects/${projectId}/documents/handoff`);
    expect(after.versions).toHaveLength(before.versions.length);
    expect(after.current?.body).toBe(before.current?.body);
  });

  it('a changed memory file is the one new note (the old one forgotten)', async () => {
    const name = `${CLAUDE_TRANSFER_PATHS.memoryDir}/reference_staging.md`;
    const changed = rebundle(bundle, {
      [name]: (bundle.files[name] ?? '').replace('staging.example.test', 'staging2.example.test'),
    });
    const response = await transfer(bundleZip(changed));
    expect(response.statusCode, response.body).toBe(200);
    expect(response.json<ClaudeTransfer>().applied?.memoryNotes).toEqual({
      created: 1,
      unchanged: 3,
      review: 0,
      refused: 0,
    });
    const notes = await memories();
    expect(notes).toHaveLength(4);
    expect(notes.some((note) => note.text.includes('staging2.example.test'))).toBe(true);
    expect(notes.some((note) => note.text.includes('staging.example.test.'))).toBe(false);
  });

  it('the import report gains a "From Claude Code" section with the counts; another project has none', async () => {
    const report = {
      importId: projectId,
      itemId: projectId,
      projectId,
      name: 'Acme',
      reimportOf: null,
      files: null,
      analysis: null,
      sections: [],
      live: true,
    };
    const services = t.built.services;
    const section = (await withFromClaude(services.db, services, report)).fromClaude;
    expect(section).toMatchObject({ transferId: first.id, counts: bundle.manifest.counts });
    expect(section?.applied?.ledger).toEqual({ done: 3, inProgress: 2, open: 3 });
    const other = await call<{ id: string }>('POST', '/v1/code/projects', { name: 'Other', source: { kind: 'empty' } });
    expect((await withFromClaude(services.db, services, { ...report, projectId: other.id })).fromClaude).toBeNull();
  });

  it('"Continue from Claude Code" opens a session with the takeover context; a normal session has none', async () => {
    const result = await call<ContinueFromClaudeResult>('POST', `${transferUrl()}/${first.id}/continue`);
    expect(result.draftMessage).toContain('re-check the live state');
    expect(result.sections.map((section) => section.label)).toEqual([
      'Where Claude Code left off',
      'The plan’s ledger',
      'The plan',
      'Claude Code’s memory',
      'Rules from CLAUDE.md files',
      'Claude Code’s last turns',
    ]);
    const context = await call<CodeStartingContext>('GET', `/v1/code/sessions/${result.sessionId}/context`);
    const labels = context.items.map((item) => item.label);
    expect(labels).toEqual(
      expect.arrayContaining(['Where Claude Code left off', 'The plan’s ledger', 'Claude Code’s last turns']),
    );
    const principal = await localPrincipal(t.handle.db, new Date());
    const sections = await takeoverSections(t.built.services, principal, { id: result.sessionId, projectId });
    const text = sections.map((section) => section.text).join('\n');
    expect(text).toContain('Done 3, in progress 2, not started 3.');
    expect(text).toContain('api:create');
    expect(text).toContain('## R1: Backend');
    expect(text).toContain('The list and get routes are done; create is still running.');
    expect(text).toContain('Nothing that was running in Claude Code is running here.');
    expect(text).not.toContain(PLANTED_TOKEN);

    const plain = await call<{ id: string }>('POST', `/v1/code/projects/${projectId}/sessions`, { toolHost: 'server' });
    const control = await call<CodeStartingContext>('GET', `/v1/code/sessions/${plain.id}/context`);
    expect(control.items.map((item) => item.label)).not.toContain('Where Claude Code left off');
    expect(await takeoverSections(t.built.services, principal, { id: plain.id, projectId })).toEqual([]);
  });

  it('refuses a bundle that fails its checks, saying why, and writes nothing', async () => {
    const before = (await call<ClaudeTransferList>('GET', transferUrl())).transfers[0]?.updatedAt;
    const tampered = { ...bundle.files, [`${CLAUDE_TRANSFER_PATHS.memoryDir}/user_role.md`]: 'changed after export' };
    const cases: [Uint8Array, RegExp][] = [
      [bundleZip({ ...bundle, files: tampered }), /checksum_mismatch.*user_role\.md does not match its checksum/],
      [
        makeZip([{ name: 'README.md', data: Buffer.from('# hi\n') }]),
        /not_a_bundle.*not a Claude Code transfer bundle/,
      ],
      [
        bundleZip(
          rebundle(bundle, {
            [CLAUDE_TRANSFER_PATHS.ledger]: JSON.stringify({ sources: [], lines: [{ status: 'maybe' }], counts: {} }),
          }),
        ),
        /not_a_bundle.*ledger\.json does not match format v1/,
      ],
    ];
    for (const [zip, message] of cases) {
      const response = await transfer(zip);
      expect(response.statusCode, response.body).toBe(400);
      expect(response.json<{ error: { code: string; message: string } }>().error.message).toMatch(message);
    }
    expect((await call<ClaudeTransferList>('GET', transferUrl())).transfers[0]?.updatedAt).toBe(before);
  });
});
