/**
 * `GET …/file-bytes` on SQLite (./file-bytes.ts): the bytes of a binary file byte for byte with the right type;
 * HTTP `Range` (206 with `Content-Range`, an open and a suffix range, 416 past the end) and `Accept-Ranges`; the
 * same refusals as the text read (a path out of the project, a symlink out of it, a protected path, a folder, a file
 * that is not there); `nosniff` and `sandbox` on every answer; and a plain-text name never answered as HTML.
 */
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { CodeProject } from '../../../src/api/contract/index.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { folderOfProject } from '../project-folders/folder.ts';
import { contentTypeOf } from './file-bytes.ts';

describe('reading a project file as bytes', () => {
  let t: TestServer;
  let outside: string;
  let project: CodeProject;
  const bytes = randomBytes(1000);
  const get = (path: string, headers: Record<string, string> = {}) =>
    t.request('GET', `/v1/code/projects/${project.id}/file-bytes?path=${encodeURIComponent(path)}`, {
      token: t.local.accessToken,
      headers,
    });
  const code = (response: { readonly body: string }) =>
    (JSON.parse(response.body) as { error: { code: string } }).error.code;

  beforeAll(async () => {
    outside = await mkdtemp(join(tmpdir(), 'file-bytes-outside-'));
    t = await testServer();
    const created = await t.request('POST', '/v1/code/projects', {
      token: t.local.accessToken,
      body: { name: 'Media', source: { kind: 'empty' } },
    });
    project = created.json<CodeProject>();
    const folder = await folderOfProject(t.built.services, project.id);
    if (folder === null) throw new Error('no folder');
    await t.request('PATCH', `/v1/code/projects/${project.id}`, {
      token: t.local.accessToken,
      body: { settings: { protectedPaths: ['secrets/**'] } },
    });
    await writeFile(join(folder, 'clip.mp4'), bytes);
    await writeFile(join(folder, 'page.html'), '<script>alert(1)</script>');
    await writeFile(join(outside, 'secret.png'), 'x');
    await symlink(join(outside, 'secret.png'), join(folder, 'link.png'));
  });
  afterAll(async () => {
    await t.close();
    await rm(outside, { recursive: true, force: true });
  });

  it('answers the bytes with their type, nosniff, sandbox and Accept-Ranges', async () => {
    const response = await get('clip.mp4');
    expect(response.statusCode).toBe(200);
    expect(Buffer.compare(response.rawPayload, bytes)).toBe(0);
    expect(response.headers['content-type']).toBe('video/mp4');
    expect(response.headers['accept-ranges']).toBe('bytes');
    expect(response.headers['x-content-type-options']).toBe('nosniff');
    expect(response.headers['content-security-policy']).toBe('sandbox');
  });

  it('serves ranges: closed, open, suffix, and 416 past the end', async () => {
    const closed = await get('clip.mp4', { range: 'bytes=10-19' });
    expect(closed.statusCode).toBe(206);
    expect(closed.headers['content-range']).toBe('bytes 10-19/1000');
    expect(Buffer.compare(closed.rawPayload, bytes.subarray(10, 20))).toBe(0);
    const open = await get('clip.mp4', { range: 'bytes=990-' });
    expect(Buffer.compare(open.rawPayload, bytes.subarray(990))).toBe(0);
    const suffix = await get('clip.mp4', { range: 'bytes=-5' });
    expect(Buffer.compare(suffix.rawPayload, bytes.subarray(995))).toBe(0);
    const past = await get('clip.mp4', { range: 'bytes=1000-' });
    expect(past.statusCode).toBe(416);
    expect(past.headers['content-range']).toBe('bytes */1000');
  });

  it('never answers a page type, and refuses what the text read refuses', async () => {
    expect((await get('page.html')).headers['content-type']).toBe('application/octet-stream');
    expect(contentTypeOf('Model.GLB')).toBe('model/gltf-binary');
    expect(code(await get('../etc/passwd'))).toBe('forbidden');
    expect(code(await get('link.png'))).toBe('forbidden');
    expect(code(await get('secrets/key.png'))).toBe('forbidden');
    expect(code(await get('missing.png'))).toBe('not_found');
    expect(code(await get('.'))).toBe('validation');
  });
});
