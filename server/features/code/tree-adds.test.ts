/**
 * The file tree's additions over HTTP, on SQLite (./tree-adds.ts): a new file (`writeCodeFile` with `baseEtag: null`)
 * and a new folder, nested paths included; an upload of text and of binary bytes placed byte for byte through the
 * chunked uploads; each conflict choice (`ask` refused and the upload kept, `replace`, `keepBoth`, `skip`); refusals
 * of a path leaving the project (`..`, a symlink out of it), `.git` at any depth, a protected glob, and someone
 * else's or an unfinished upload. Each addition shows in `git status`, is audited, and is pushed as
 * `code.files.changed`. Each rule is also run under its planted mutant (`treeAddSeams`), which must break it: the
 * negative controls.
 */
import { randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, rm, stat, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type {
  AuditEvent,
  CodeProject,
  CodeUploadPlaced,
  CursorPage,
  GitStatusOutput,
} from '../../../src/api/contract/index.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { folderOfProject } from '../project-folders/folder.ts';
import { auditDb } from '../audit/repo.ts';
import { uploadsDb } from '../uploads/repo.ts';
import { LOCAL_ORG_ID } from '../../core/auth/principal.ts';
import { isProtectedHere, treeAddSeams } from './tree-adds.ts';
import { detached } from '../../core/db/connection-guard.ts';

const CHUNK = 65_536;
const exists = (path: string): Promise<boolean> =>
  stat(path).then(
    () => true,
    () => false,
  );

describe('adding to a project from the file tree', () => {
  let t: TestServer;
  let outside: string;
  let project: CodeProject;
  let folder: string;
  const call = (method: string, url: string, body?: unknown) =>
    t.request(method, url, { token: t.local.accessToken, ...(body === undefined ? {} : { body }) });
  const errorCode = (response: { readonly body: string }) =>
    (JSON.parse(response.body) as { error: { code: string } }).error.code;

  beforeAll(async () => {
    outside = await mkdtemp(join(tmpdir(), 'tree-adds-outside-'));
    t = await testServer({ UPLOAD_CHUNK_BYTES: String(CHUNK) });
    const created = await call('POST', '/v1/code/projects', { name: 'Notes', source: { kind: 'empty' } });
    expect(created.statusCode, created.body).toBe(200);
    project = created.json<CodeProject>();
    const found = await folderOfProject(t.built.services, project.id);
    if (found === null) throw new Error('no folder');
    folder = found;
    const patched = await call('PATCH', `/v1/code/projects/${project.id}`, {
      settings: { protectedPaths: ['secrets/**', '.env*'] },
    });
    expect(patched.statusCode, patched.body).toBe(200);
    await symlink(outside, join(folder, 'out'));
  });
  afterAll(async () => {
    await t.close();
    await rm(outside, { recursive: true, force: true });
  });
  afterEach(() => {
    treeAddSeams.mutant = undefined;
    vi.restoreAllMocks();
  });

  /** One finished upload of `bytes` through the chunked protocol (its id). */
  async function upload(bytes: Uint8Array, name = 'file.bin'): Promise<string> {
    const session = (
      await call('POST', '/v1/uploads', { name, mimeType: 'application/octet-stream', sizeBytes: bytes.length })
    ).json<{ uploadId: string }>();
    for (let index = 0, offset = 0; offset < bytes.length || index === 0; index += 1, offset += CHUNK) {
      const put = await t.request('PUT', `/v1/uploads/${session.uploadId}/chunks/${String(index)}`, {
        token: t.local.accessToken,
        body: bytes.subarray(offset, offset + CHUNK),
      });
      expect(put.statusCode, put.body).toBe(204);
      if (bytes.length === 0) break;
    }
    const done = await call('POST', `/v1/uploads/${session.uploadId}/complete`);
    expect(done.statusCode, done.body).toBe(200);
    return session.uploadId;
  }
  const place = (body: Record<string, unknown>) => call('POST', `/v1/code/projects/${project.id}/uploads`, body);
  /** The upload's row while it is still a finished upload someone owns (placing it hands it to the collection). */
  const uploadRow = (id: string) =>
    uploadsDb(t.built.services.db)
      .selectFrom('attachments')
      .select('id')
      .where('id', '=', id)
      .where('status', '=', 'complete')
      .where('user_id', 'is not', null)
      .executeTakeFirst();
  const gitStatus = async () =>
    (await call('GET', `/v1/code/projects/${project.id}/git/status`)).json<GitStatusOutput>().files.map((f) => f.path);
  /** The audit log's additions (the API answers who and what; the details are read from the table). */
  const audited = async () => {
    const listed = (await call('GET', '/v1/admin/audit?limit=100&action=project.filesAdded')).json<
      CursorPage<AuditEvent>
    >();
    expect(listed.data.every((event) => event.targetId === project.id && event.targetKind === 'project')).toBe(true);
    const rows = await auditDb(t.handle.db)
      .selectFrom('audit_events')
      .select(['details', 'action'])
      .where('action', '=', 'project.filesAdded')
      .execute();
    expect(rows.length).toBe(listed.data.length);
    return rows.map((row) => (typeof row.details === 'string' ? (JSON.parse(row.details) as unknown) : row.details));
  };

  it('placing an upload holds no write lock while it copies: a write elsewhere answers meanwhile (2026-11-25 hang)', async () => {
    const id = await upload(new TextEncoder().encode('slow bytes\n'), 'slow.txt');
    // The storage read takes a while (a big file, a slow disk): another request's write must not wait for it.
    const storage = t.built.services.storage;
    const original = storage.get.bind(storage);
    let during: number | undefined;
    vi.spyOn(storage, 'get').mockImplementation(async (key) => {
      const started = Date.now();
      // Another request: a call chain of its own (`detached`), as a second browser tab's would be.
      const other = await detached(() =>
        call('POST', '/v1/code/projects', { name: 'Elsewhere', source: { kind: 'empty' } }),
      );
      expect(other.statusCode, other.body).toBe(200);
      during = Date.now() - started;
      return original(key);
    });
    const placed = await place({ uploadId: id, path: 'slow.txt' });
    expect(placed.statusCode, placed.body).toBe(200);
    expect(placed.json<CodeUploadPlaced>()).toMatchObject({ outcome: 'created' });
    // Before the fix the placement held the writer from its claim on: the other write waited its 10 s and failed.
    expect(during).toBeLessThan(2_000);
    expect(await readFile(join(folder, 'slow.txt'), 'utf8')).toBe('slow bytes\n');
    expect(await uploadRow(id)).toBeUndefined();
    expect((await readdir(folder)).filter((name) => name.startsWith('.cc-upload-'))).toEqual([]);
  });

  it('creates a new file (nested), refuses its name a second time, and audits it', async () => {
    const published = vi.spyOn(t.built.services.hooks, 'publishRealtime');
    const made = await call('PUT', `/v1/code/projects/${project.id}/file`, {
      path: 'docs/plan/notes.md',
      content: '',
      baseEtag: null,
    });
    expect(made.statusCode, made.body).toBe(200);
    expect(await readFile(join(folder, 'docs/plan/notes.md'), 'utf8')).toBe('');
    const again = await call('PUT', `/v1/code/projects/${project.id}/file`, {
      path: 'docs/plan/notes.md',
      content: '',
      baseEtag: null,
    });
    expect(errorCode(again)).toBe('conflict');
    expect(await gitStatus()).toContain('docs/plan/notes.md');
    expect(await audited()).toContainEqual(expect.objectContaining({ path: 'docs/plan/notes.md', via: 'new' }));
    expect(published).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      expect.objectContaining({ type: 'code.files.changed', paths: ['docs/plan/notes.md'] }),
    );
  });

  it('creates a new folder (nested) and refuses one that is there; its mutant creates over it', async () => {
    const published = vi.spyOn(t.built.services.hooks, 'publishRealtime');
    const made = await call('POST', `/v1/code/projects/${project.id}/folders`, { path: 'assets/images' });
    expect(made.statusCode, made.body).toBe(200);
    expect((await stat(join(folder, 'assets/images'))).isDirectory()).toBe(true);
    expect(published).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      expect.objectContaining({ type: 'code.files.changed', paths: ['assets/images'] }),
    );
    expect(await audited()).toContainEqual(expect.objectContaining({ path: 'assets/images', kind: 'folder' }));
    const again = await call('POST', `/v1/code/projects/${project.id}/folders`, { path: 'assets/images' });
    expect(errorCode(again)).toBe('conflict');
    treeAddSeams.mutant = 'ignoreConflict';
    expect((await call('POST', `/v1/code/projects/${project.id}/folders`, { path: 'assets/images' })).statusCode).toBe(
      200,
    );
  });

  it('places a text file and a binary file byte for byte, used up after, shown in git status', async () => {
    const text = new TextEncoder().encode('Notes on the project\r\nline two\n');
    const binary = randomBytes(CHUNK * 2 + 17);
    binary[0] = 0; // a NUL: a text decoder would call it binary or mangle it
    const textId = await upload(text, 'notes.txt');
    const binaryId = await upload(binary, 'logo.png');
    const placedText = await place({ uploadId: textId, path: 'notes.txt' });
    expect(placedText.statusCode, placedText.body).toBe(200);
    expect(placedText.json<CodeUploadPlaced>()).toMatchObject({ path: 'notes.txt', outcome: 'created', size: 31 });
    const placedBinary = await place({ uploadId: binaryId, path: 'assets/logo.png' });
    expect(placedBinary.statusCode, placedBinary.body).toBe(200);
    expect(Buffer.compare(await readFile(join(folder, 'notes.txt')), Buffer.from(text))).toBe(0);
    expect(Buffer.compare(await readFile(join(folder, 'assets/logo.png')), binary)).toBe(0);
    expect(placedBinary.json<CodeUploadPlaced>().etag).toMatch(/^sha256:[0-9a-f]{64}$/);
    // Used up: the upload was handed to the collection (owned by nobody), so it cannot be placed twice.
    expect(await uploadRow(binaryId)).toBeUndefined();
    expect(errorCode(await place({ uploadId: binaryId, path: 'again.png' }))).toBe('validation');
    const status = await gitStatus();
    expect(status).toEqual(expect.arrayContaining(['notes.txt', 'assets/logo.png']));
    expect(await audited()).toContainEqual(
      expect.objectContaining({ path: 'assets/logo.png', via: 'upload', outcome: 'created', size: binary.length }),
    );
  });

  it('asks about a taken name (the upload kept), then replaces, keeps both or skips', async () => {
    const id = await upload(new TextEncoder().encode('second version\n'), 'notes.txt');
    const asked = await place({ uploadId: id, path: 'notes.txt' });
    expect(errorCode(asked)).toBe('conflict');
    expect(await uploadRow(id)).toBeDefined(); // kept for the choice
    expect(await readFile(join(folder, 'notes.txt'), 'utf8')).toBe('Notes on the project\r\nline two\n');

    const both = await place({ uploadId: id, path: 'notes.txt', onConflict: 'keepBoth' });
    expect(both.json<CodeUploadPlaced>()).toMatchObject({ path: 'notes (2).txt', outcome: 'created' });
    expect(await readFile(join(folder, 'notes (2).txt'), 'utf8')).toBe('second version\n');

    const replaceId = await upload(new TextEncoder().encode('replaced\n'), 'notes.txt');
    const replaced = await place({ uploadId: replaceId, path: 'notes.txt', onConflict: 'replace' });
    expect(replaced.json<CodeUploadPlaced>()).toMatchObject({ path: 'notes.txt', outcome: 'replaced' });
    expect(await readFile(join(folder, 'notes.txt'), 'utf8')).toBe('replaced\n');
    // No temporary copy left beside it.
    expect((await readdir(folder)).filter((name) => name.includes('cc-upload'))).toEqual([]);

    const skipId = await upload(new TextEncoder().encode('never written\n'), 'notes.txt');
    const skipped = await place({ uploadId: skipId, path: 'notes.txt', onConflict: 'skip' });
    expect(skipped.json<CodeUploadPlaced>()).toMatchObject({ outcome: 'skipped', etag: null });
    expect(await readFile(join(folder, 'notes.txt'), 'utf8')).toBe('replaced\n');

    // A folder is never replaced by a file.
    const onFolder = await upload(new TextEncoder().encode('x'), 'assets');
    expect(errorCode(await place({ uploadId: onFolder, path: 'assets', onConflict: 'replace' }))).toBe('conflict');

    // The mutant ignores the taken name: `ask` overwrites what was there.
    treeAddSeams.mutant = 'ignoreConflict';
    const blind = await upload(new TextEncoder().encode('overwritten\n'), 'notes.txt');
    expect((await place({ uploadId: blind, path: 'notes.txt' })).statusCode).toBe(200);
    expect(await readFile(join(folder, 'notes.txt'), 'utf8')).toBe('overwritten\n');
  });

  it('refuses paths outside the project: `..`, an absolute path, and a symlink out of it', async () => {
    const id = await upload(new TextEncoder().encode('escape\n'), 'x.txt');
    expect(errorCode(await place({ uploadId: id, path: '../x.txt' }))).toBe('forbidden');
    expect(errorCode(await place({ uploadId: id, path: '/etc/x.txt' }))).toBe('forbidden');
    expect(errorCode(await place({ uploadId: id, path: 'out/x.txt' }))).toBe('forbidden');
    expect(errorCode(await call('POST', `/v1/code/projects/${project.id}/folders`, { path: '../elsewhere' }))).toBe(
      'forbidden',
    );
    expect(errorCode(await call('POST', `/v1/code/projects/${project.id}/folders`, { path: 'out/sub' }))).toBe(
      'forbidden',
    );
    expect(await exists(join(outside, 'x.txt'))).toBe(false);
    expect(await exists(join(outside, 'sub'))).toBe(false);

    // The mutant skips the tool host's confinement: the file lands outside the project, through the link.
    treeAddSeams.mutant = 'skipConfinement';
    expect((await place({ uploadId: id, path: 'out/x.txt' })).statusCode).toBe(200);
    expect(await exists(join(outside, 'x.txt'))).toBe(true);
  });

  it('refuses .git at any depth and the project’s protected paths; its mutant writes them', async () => {
    await mkdir(join(folder, 'repos/inner/.git/hooks'), { recursive: true });
    const id = await upload(new TextEncoder().encode('#!/bin/sh\n'), 'post-checkout');
    for (const path of ['.git/hooks/post-checkout', 'repos/inner/.git/hooks/post-checkout', 'secrets/key', '.env']) {
      expect(errorCode(await place({ uploadId: id, path })), path).toBe('forbidden');
    }
    expect(errorCode(await call('POST', `/v1/code/projects/${project.id}/folders`, { path: 'secrets/more' }))).toBe(
      'forbidden',
    );
    // New file (`writeCodeFile` with no etag) is held to the same rule: a nested repository's hooks too.
    for (const path of ['repos/inner/.git/hooks/pre-commit', 'repos/inner/.git/config', 'secrets/new.txt']) {
      const made = await call('PUT', `/v1/code/projects/${project.id}/file`, { path, content: 'x', baseEtag: null });
      expect(errorCode(made), path).toBe('forbidden');
    }
    // Windows reads these as `.git` (trailing dot or space, a stream name, the 8.3 short name).
    for (const path of ['.git./config', '.git /config', '.git::$INDEX_ALLOCATION/config', 'GIT~1/config']) {
      expect(['forbidden', 'validation'], path).toContain(errorCode(await place({ uploadId: id, path })));
    }
    expect(await exists(join(folder, 'repos/inner/.git/hooks/post-checkout'))).toBe(false);
    expect(await exists(join(folder, 'repos/inner/.git/hooks/pre-commit'))).toBe(false);
    expect(await exists(join(folder, 'secrets'))).toBe(false);

    treeAddSeams.mutant = 'skipProtected';
    expect((await place({ uploadId: id, path: 'repos/inner/.git/hooks/post-checkout' })).statusCode).toBe(200);
    expect(await exists(join(folder, 'repos/inner/.git/hooks/post-checkout'))).toBe(true);
  });

  it('refuses bad names, and an upload that is not finished or not the caller’s', async () => {
    const id = await upload(new TextEncoder().encode('x'), 'x');
    expect(errorCode(await place({ uploadId: id, path: 'a\\b.txt' }))).toBe('validation');
    expect(errorCode(await place({ uploadId: id, path: 'bad\u0007name' }))).toBe('validation');
    expect(errorCode(await place({ uploadId: id, path: `${'x'.repeat(256)}.txt` }))).toBe('validation');
    expect(errorCode(await place({ uploadId: id, path: '.' }))).toBe('validation');
    for (const path of ['aux.txt', 'CON', 'notes.', 'notes ', 'a:b.txt']) {
      expect(errorCode(await place({ uploadId: id, path })), path).toBe('validation');
    }
    expect(await exists(join(folder, 'notes.'))).toBe(false);
    treeAddSeams.mutant = 'windowsNames';
    expect((await place({ uploadId: id, path: 'notes.' })).statusCode).toBe(200);
    treeAddSeams.mutant = undefined;

    const pending = (await call('POST', '/v1/uploads', { name: 'half', mimeType: 'text/plain', sizeBytes: 10 })).json<{
      uploadId: string;
    }>().uploadId;
    expect(errorCode(await place({ uploadId: pending, path: 'half.txt' }))).toBe('validation');

    // Someone else's upload: the row moved to another person.
    const theirs = await upload(new TextEncoder().encode('theirs\n'), 'theirs.txt');
    await uploadsDb(t.built.services.db)
      .updateTable('attachments')
      .set({ user_id: null })
      .where('id', '=', theirs)
      .execute();
    expect(errorCode(await place({ uploadId: theirs, path: 'theirs.txt' }))).toBe('validation');
    expect(await exists(join(folder, 'theirs.txt'))).toBe(false);
    treeAddSeams.mutant = 'anyUpload';
    expect((await place({ uploadId: theirs, path: 'theirs.txt' })).statusCode).toBe(200);
    expect(await exists(join(folder, 'theirs.txt'))).toBe(true);
  });

  it('uses the upload up; its mutant leaves it to be placed again', async () => {
    treeAddSeams.mutant = 'keepUpload';
    const id = await upload(new TextEncoder().encode('twice\n'), 'twice.txt');
    expect((await place({ uploadId: id, path: 'twice.txt' })).statusCode).toBe(200);
    expect((await place({ uploadId: id, path: 'twice-again.txt' })).statusCode).toBe(200);
    treeAddSeams.mutant = undefined;
    const used = await upload(new TextEncoder().encode('once\n'), 'once.txt');
    expect((await place({ uploadId: used, path: 'once.txt' })).statusCode).toBe(200);
    expect(errorCode(await place({ uploadId: used, path: 'once-again.txt' }))).toBe('validation');
  });

  it('refuses an upload that something else uses (a Files drive entry, a chat); its mutant takes it', async () => {
    const id = await upload(new TextEncoder().encode('kept in Files\n'), 'drive.txt');
    const filed = await call('POST', '/v1/files', { attachmentId: id, folderId: null });
    expect(filed.statusCode, filed.body).toBe(200);
    const fileId = filed.json<{ id: string }>().id;
    expect(errorCode(await place({ uploadId: id, path: 'drive.txt' }))).toBe('validation');
    expect(await exists(join(folder, 'drive.txt'))).toBe(false);
    expect((await call('GET', `/v1/files/${fileId}`)).statusCode).toBe(200);
    expect(await uploadRow(id)).toBeDefined();

    // An upload sent with a chat message (conversation_id set) is the message's.
    const chat = await upload(new TextEncoder().encode('on a message\n'), 'chat.txt');
    await uploadsDb(t.built.services.db)
      .updateTable('attachments')
      .set({ conversation_id: '00000000-0000-4000-8000-000000000001' })
      .where('id', '=', chat)
      .execute();
    expect(errorCode(await place({ uploadId: chat, path: 'chat.txt' }))).toBe('validation');

    // The mutant drops the "nothing else uses it" check: the drive file's upload is taken from under it.
    treeAddSeams.mutant = 'referencedUpload';
    expect((await place({ uploadId: id, path: 'drive.txt' })).statusCode).toBe(200);
    expect(await uploadRow(id)).toBeUndefined();
  });

  it('refuses past the storage limit (nothing written, the upload kept); its mutant writes', async () => {
    const id = await upload(new TextEncoder().encode('over the limit\n'), 'big.txt');
    const limits = t.built.services.db.$extendTables<{
      storage_limits: {
        subject_kind: string;
        subject_id: string;
        limit_bytes: number | null;
        set_by: null;
        set_at: Date;
      };
    }>();
    for (const subject of [
      { kind: 'org', id: LOCAL_ORG_ID },
      { kind: 'person', id: t.local.userId },
    ]) {
      await limits
        .insertInto('storage_limits')
        .values({
          subject_kind: subject.kind,
          subject_id: subject.id,
          limit_bytes: 1,
          set_by: null,
          set_at: new Date(),
        })
        .execute();
    }
    try {
      expect(errorCode(await place({ uploadId: id, path: 'big.txt' }))).toBe('quota_exceeded');
      expect(await exists(join(folder, 'big.txt'))).toBe(false);
      expect(await uploadRow(id)).toBeDefined();
      treeAddSeams.mutant = 'skipLimit';
      expect((await place({ uploadId: id, path: 'big.txt' })).statusCode).toBe(200);
    } finally {
      await limits.deleteFrom('storage_limits').execute();
    }
  });

  // One upload limit for every upload (2026-12-20): Settings › Uploads and imports, never a project upload's own 100 MB ceiling.
  it('follows the one upload limit: over 100 MB within it is placed; over the limit an admin set is refused', async () => {
    const sized = async (name: string, bytes: number): Promise<string> => {
      const id = await upload(new TextEncoder().encode('pretends to be large\n'), name);
      await uploadsDb(t.built.services.db)
        .updateTable('attachments')
        .set({ size_bytes: bytes })
        .where('id', '=', id)
        .execute();
      return id;
    };
    const big = await sized('big.bin', 150_000_000);
    const placed = await place({ uploadId: big, path: 'big.bin' });
    expect(placed.statusCode, placed.body).toBe(200);
    expect(await exists(join(folder, 'big.bin'))).toBe(true);

    const set = await call('PATCH', '/v1/server/upload-limits', { uploadMaxBytes: 1_000_000 });
    expect(set.statusCode, set.body).toBe(200);
    try {
      const id = await sized('large.bin', 1_000_001);
      expect(errorCode(await place({ uploadId: id, path: 'large.bin' }))).toBe('validation');
      expect(await exists(join(folder, 'large.bin'))).toBe(false);
    } finally {
      expect((await call('PATCH', '/v1/server/upload-limits', { uploadMaxBytes: null })).statusCode).toBe(200);
    }
  });

  it('keeps a replaced script executable and replaces a file with a long name', async () => {
    const script = join(folder, 'run.sh');
    const first = await upload(new TextEncoder().encode('#!/bin/sh\necho one\n'), 'run.sh');
    expect((await place({ uploadId: first, path: 'run.sh' })).statusCode).toBe(200);
    await import('node:fs/promises').then(({ chmod }) => chmod(script, 0o755));
    const second = await upload(new TextEncoder().encode('#!/bin/sh\necho two\n'), 'run.sh');
    expect((await place({ uploadId: second, path: 'run.sh', onConflict: 'replace' })).statusCode).toBe(200);
    expect((await stat(script)).mode & 0o777).toBe(0o755);

    const long = `${'n'.repeat(250)}.txt`;
    const a = await upload(new TextEncoder().encode('a\n'), 'long.txt');
    expect((await place({ uploadId: a, path: long })).statusCode).toBe(200);
    const b = await upload(new TextEncoder().encode('b\n'), 'long.txt');
    const replaced = await place({ uploadId: b, path: long, onConflict: 'replace' });
    expect(replaced.statusCode, replaced.body).toBe(200);
    expect(await readFile(join(folder, long), 'utf8')).toBe('b\n');
  });

  it('matches protected globs without case where the file system has none', () => {
    expect(isProtectedHere(['secrets/**'], 'Secrets/key', true)).toBe(true);
    expect(isProtectedHere(['secrets/**'], 'Secrets/key', false)).toBe(false);
    expect(isProtectedHere(['.env*'], '.ENV.local', true)).toBe(true);
  });
});
