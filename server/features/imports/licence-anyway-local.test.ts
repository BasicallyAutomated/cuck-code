/**
 * Licences set project by project (2026-11-30), in LOCAL mode through the real routes and the durable job:
 *
 *   L1  NEGATIVE CONTROL: the organisation's default policy blocks strong copyleft, so a project whose lockfile has a
 *       GPL-3.0 package (ffmpeg-static) is refused (`safety_blocked`), by licences alone: the item names the class,
 *       and its project is kept, empty
 *   L2  "Import anyway" sets that project's own licence setting (strong copyleft: warn) and the import lands; the
 *       organisation's policy is unchanged
 *   L3  a project's own override lets an import pass that the organisation's policy blocks (a re-import into a
 *       project set to strong copyleft: off), while the same re-import into a project with no override is refused
 *   L4  the override is the manual scan's too, and an invalid action is refused; `{}` puts the class back to the
 *       organisation's
 *   L5  a block by anything else (a secret, under `secrets: block`) offers no "import anyway": no classes named, the
 *       project dropped, and the endpoint refuses it
 */
import { randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { CodeImportJob, CodeProject, SafetyScan, SafetyScansPage } from '../../../src/api/contract/index.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { folderOfProject } from '../project-folders/folder.ts';
import { DEFAULT_POLICY } from '../safety-scans/policy.ts';

const TOKEN = randomBytes(24).toString('hex');
const PLANTED_KEY = ['AKIA', 'QZ7XK2M9', 'TR4WB8YN'].join('');

const GPL_LOCK = JSON.stringify({
  name: 'overlay',
  lockfileVersion: 3,
  packages: {
    '': { name: 'overlay' },
    'node_modules/ffmpeg-static': { version: '5.2.0', license: 'GPL-3.0-or-later' },
    'node_modules/left-pad': { version: '1.3.0', license: 'MIT' },
  },
});

describe('per-project licence setting (local mode, sqlite)', () => {
  let t: TestServer;
  let work: string;
  let serverRoot: string;
  const call = (method: string, url: string, body?: unknown) =>
    t.request(method, url, { token: TOKEN, ...(body === undefined ? {} : { body }) });

  async function fixture(name: string, files: Readonly<Record<string, string>>): Promise<string> {
    const dir = path.join(serverRoot, name);
    for (const [relative, text] of Object.entries(files)) {
      await mkdir(path.dirname(path.join(dir, relative)), { recursive: true });
      await writeFile(path.join(dir, relative), text);
    }
    return dir;
  }
  async function read(id: string): Promise<CodeImportJob> {
    const response = await call('GET', `/v1/code/imports/${id}`);
    expect(response.statusCode, response.body).toBe(200);
    return response.json<CodeImportJob>();
  }
  async function imported(name: string, dir: string): Promise<CodeImportJob> {
    const response = await call('POST', '/v1/code/imports', {
      projects: [{ name, source: { kind: 'serverPath', path: dir }, analysis: false }],
    });
    expect(response.statusCode, response.body).toBe(200);
    await t.runJobs();
    return read(response.json<CodeImportJob>().id);
  }
  async function reimported(job: CodeImportJob, dir: string): Promise<CodeImportJob> {
    const item = job.items[0];
    if (item === undefined) throw new Error('no item');
    const response = await call('POST', `/v1/code/imports/${job.id}/items/${item.id}/reimport`, {
      source: { kind: 'serverPath', path: dir },
    });
    expect(response.statusCode, response.body).toBe(200);
    await t.runJobs();
    return read(response.json<CodeImportJob>().id);
  }
  async function project(id: string): Promise<CodeProject> {
    const response = await call('GET', `/v1/code/projects/${id}`);
    expect(response.statusCode, response.body).toBe(200);
    return response.json<CodeProject>();
  }
  async function orgPolicy(): Promise<SafetyScansPage['policy']> {
    const page = await call('GET', '/v1/governance/safety');
    expect(page.statusCode, page.body).toBe(200);
    return page.json<SafetyScansPage>().policy;
  }

  let overlay = '';
  let plain = '';

  beforeAll(async () => {
    work = await realpath(await mkdtemp(path.join(tmpdir(), 'cc-licence-local-')));
    serverRoot = path.join(work, 'server-sources');
    t = await testServer({
      PROJECTS_ROOT: path.join(work, 'projects'),
      LOCAL_TOKEN: TOKEN,
      IMPORT_SERVER_ROOTS: serverRoot,
    });
    overlay = await fixture('overlay', { 'package-lock.json': GPL_LOCK, 'src/main.js': 'console.log("overlay");\n' });
    plain = await fixture('plain', { 'src/index.js': 'export const ok = true;\n' });
  }, 120_000);

  afterAll(async () => {
    await t.close();
    await rm(work, { recursive: true, force: true });
  });

  let blocked: CodeImportJob;

  it('L1 NEGATIVE CONTROL: the organisation’s default blocks the GPL dependency, by licences alone; the project is kept', async () => {
    expect((await orgPolicy()).licences['strong-copyleft']).toBe('block');
    blocked = await imported('overlay', overlay);
    const item = blocked.items[0];
    expect(item?.phase).toBe('failed');
    expect(item?.error).toMatchObject({ code: 'safety_blocked', licences: ['strong-copyleft'] });
    expect(item?.error?.message).toContain('ffmpeg-static');
    expect(item?.projectId).not.toBeNull();
    const kept = await project(item?.projectId ?? '');
    expect(kept.settings.licences).toEqual({});
    expect(await readdir((await folderOfProject(t.built.services, kept.id)) ?? '')).not.toContain('package-lock.json');
  });

  it('L2 "import anyway" sets the project’s own licence setting and the import lands; the org policy is unchanged', async () => {
    const item = blocked.items[0];
    if (item === undefined) throw new Error('no item');
    const started = await call('POST', `/v1/code/imports/${blocked.id}/items/${item.id}/import-anyway`);
    expect(started.statusCode, started.body).toBe(200);
    expect(started.json<CodeImportJob>().items[0]).toMatchObject({ phase: 'queued', error: null });
    await t.runJobs();
    const after = await read(blocked.id);
    expect(after.status).toBe('done');
    expect(after.items[0]).toMatchObject({ phase: 'done', error: null, projectId: item.projectId });
    const landed = await project(item.projectId ?? '');
    expect(landed.settings.licences).toEqual({ 'strong-copyleft': 'warn' });
    expect(await readdir((await folderOfProject(t.built.services, landed.id)) ?? '')).toContain('package-lock.json');
    expect((await orgPolicy()).licences['strong-copyleft']).toBe('block');
    // Done now: a second "import anyway" is refused.
    const again = await call('POST', `/v1/code/imports/${blocked.id}/items/${item.id}/import-anyway`);
    expect(again.statusCode).toBe(409);
  });

  it('L3 a project’s own override lets an import pass that the org blocks; the same import with no override is refused', async () => {
    const withOverride = await imported('plain-a', plain);
    const control = await imported('plain-b', plain);
    const overrideProject = withOverride.items[0]?.projectId ?? '';
    const patched = await call('PATCH', `/v1/code/projects/${overrideProject}`, {
      settings: { licences: { 'strong-copyleft': 'off' } },
    });
    expect(patched.statusCode, patched.body).toBe(200);
    expect(patched.json<CodeProject>().settings.licences).toEqual({ 'strong-copyleft': 'off' });

    const passed = await reimported(withOverride, overlay);
    expect(passed.items[0]).toMatchObject({ phase: 'done', error: null });
    const refused = await reimported(control, overlay);
    expect(refused.items[0]?.error).toMatchObject({ code: 'safety_blocked', licences: ['strong-copyleft'] });
  });

  it('L4 the override is the manual scan’s too; an invalid action is refused; {} puts the class back to the org’s', async () => {
    const job = await imported('scanned', plain);
    const id = job.items[0]?.projectId ?? '';
    await writeFile(path.join((await folderOfProject(t.built.services, id)) ?? '', 'package-lock.json'), GPL_LOCK);
    const scan = async () => {
      const response = await call('POST', `/v1/governance/safety/projects/${id}/scan`);
      expect(response.statusCode, response.body).toBe(200);
      return response.json<SafetyScan>();
    };
    expect((await scan()).verdict).toBe('block');
    const bad = await call('PATCH', `/v1/code/projects/${id}`, {
      settings: { licences: { 'strong-copyleft': 'allow' } },
    });
    expect(bad.statusCode).toBe(400);
    await call('PATCH', `/v1/code/projects/${id}`, { settings: { licences: { 'strong-copyleft': 'warn' } } });
    const warned = await scan();
    expect(warned.verdict).toBe('warn');
    expect(warned.findings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: 'licence', packageName: 'ffmpeg-static', action: 'warn' }),
      ]),
    );
    const cleared = await call('PATCH', `/v1/code/projects/${id}`, { settings: { licences: {} } });
    expect(cleared.json<CodeProject>().settings.licences).toEqual({});
    expect((await scan()).verdict).toBe('block');
  });

  it('L5 a secret block (secrets: block) names no licences, drops the project, and cannot be imported anyway', async () => {
    const set = await call('PUT', '/v1/governance/safety/policy', { ...DEFAULT_POLICY, secrets: 'block' });
    expect(set.statusCode, set.body).toBe(200);
    const leaky = await fixture('leaky', {
      'package-lock.json': GPL_LOCK,
      'src/config.ts': `export const key = '${PLANTED_KEY}';\n`,
    });
    const job = await imported('leaky', leaky);
    const item = job.items[0];
    expect(item?.error?.code).toBe('safety_blocked');
    expect(item?.error?.licences).toBeUndefined();
    expect(item?.projectId).toBeNull();
    expect(JSON.stringify(job)).not.toContain(PLANTED_KEY);
    const refused = await call('POST', `/v1/code/imports/${job.id}/items/${item?.id ?? ''}/import-anyway`);
    expect(refused.statusCode).toBe(409);
  });
});
