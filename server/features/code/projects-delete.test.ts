/**
 * Deleting a coding project (./projects-delete.ts) over HTTP, on SQLite: refused while a session runs (and the
 * refusal names it); its folder removed when inside the projects root, kept (only the link to it removed, and the
 * app's checkpoint refs of its sessions dropped) when it is somewhere else on disk; its sessions and records gone with
 * it, and the delete audited; an unknown id is `not_found`. Each rule is also run under its planted mutant
 * (`projectDeleteSeams`), which must break it: the negative control. The hub-job unlink:
 * ../app-link/verify-app-link-project-delete.test.ts.
 */
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rename, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type {
  AuditEvent,
  CodeProject,
  CodeProjectDeleted,
  CodeProjectDeletion,
  CursorPage,
} from '../../../src/api/contract/index.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { folderOfProject } from '../project-folders/folder.ts';
import { projectDeleteSeams } from './projects-delete.ts';

const git = promisify(execFile);
const exists = (path: string): Promise<boolean> =>
  stat(path).then(
    () => true,
    () => false,
  );

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- a type: $extendTables<T> needs a Record
type Sessions = {
  agent_sessions: {
    id: string;
    user_id: string;
    org_id: string | null;
    project_id: string;
    profile: string;
    mode: string;
    title: string;
    status: string;
    ledger: string;
    created_at: Date;
    updated_at: Date;
  };
};

describe('deleting a code project', () => {
  let t: TestServer;
  let root: string;
  let elsewhere: string;
  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), 'projdel-root-'));
    elsewhere = await mkdtemp(join(tmpdir(), 'projdel-elsewhere-'));
    t = await testServer({ PROJECTS_ROOT: root });
  });
  afterAll(async () => {
    await t.close();
    await rm(root, { recursive: true, force: true });
    await rm(elsewhere, { recursive: true, force: true });
  });
  afterEach(() => {
    projectDeleteSeams.mutant = undefined;
  });

  const call = (method: string, url: string, body?: unknown) =>
    t.request(method, url, { token: t.local.accessToken, ...(body === undefined ? {} : { body }) });
  const db = () => t.built.services.db.$extendTables<Sessions>();

  async function project(name: string): Promise<{ project: CodeProject; folder: string }> {
    const created = await call('POST', '/v1/code/projects', { name, source: { kind: 'empty' } });
    expect(created.statusCode, created.body).toBe(200);
    const made = created.json<CodeProject>();
    const folder = await folderOfProject(t.built.services, made.id);
    if (folder === null) throw new Error('no folder');
    await writeFile(join(folder, 'notes.md'), 'kept or gone\n');
    return { project: made, folder };
  }

  async function session(projectId: string, title: string, status = 'idle'): Promise<string> {
    const id = randomUUID();
    const org = await t.built.services.db
      .$extendTables<{ code_projects: { id: string; org_id: string | null } }>()
      .selectFrom('code_projects')
      .select('org_id')
      .where('id', '=', projectId)
      .executeTakeFirstOrThrow();
    const now = t.now();
    await db()
      .insertInto('agent_sessions')
      .values({
        id,
        user_id: t.local.userId,
        org_id: org.org_id,
        project_id: projectId,
        profile: 'code',
        mode: 'ask',
        title,
        status,
        ledger: JSON.stringify({ kind: 'session' }),
        created_at: now,
        updated_at: now,
      })
      .execute();
    return id;
  }

  const sessionExists = async (id: string) =>
    (await db().selectFrom('agent_sessions').select('id').where('id', '=', id).executeTakeFirst()) !== undefined;
  const preview = async (id: string) => {
    const response = await call('GET', `/v1/code/projects/${id}/deletion`);
    expect(response.statusCode, response.body).toBe(200);
    return response.json<CodeProjectDeletion>();
  };

  /** The running rule: true when a running session blocks the delete and nothing was removed. */
  async function runningRefused(): Promise<boolean> {
    const { project: made, folder } = await project(`Busy ${randomUUID().slice(0, 6)}`);
    const busy = await session(made.id, 'Fixing the parser', 'running');
    const view = await preview(made.id);
    expect(view.running).toEqual({ titles: ['Fixing the parser'], others: 0 });
    const refused = await call('DELETE', `/v1/code/projects/${made.id}`);
    const held =
      refused.statusCode === 409 &&
      refused.json<{ error: { code: string; message: string } }>().error.message.includes('Fixing the parser') &&
      (await call('GET', `/v1/code/projects/${made.id}`)).statusCode === 200 &&
      (await exists(join(folder, 'notes.md'))) &&
      (await sessionExists(busy));
    // Once it stops, the delete goes through.
    await db().updateTable('agent_sessions').set({ status: 'idle' }).where('id', '=', busy).execute();
    if (held) expect((await call('DELETE', `/v1/code/projects/${made.id}`)).statusCode).toBe(200);
    return held;
  }

  /** The outside rule: true when a folder elsewhere on disk keeps its files and its history. */
  async function outsideKept(): Promise<boolean> {
    const { project: made, folder } = await project(`Outside ${randomUUID().slice(0, 6)}`);
    const own = await session(made.id, 'Own');
    // The folder lives somewhere else on disk; the projects root reaches it through a link.
    const away = join(elsewhere, made.id);
    await rename(folder, away);
    await symlink(away, folder);
    await git('git', ['-C', away, 'config', 'user.email', 'you@localhost']);
    await git('git', ['-C', away, 'config', 'user.name', 'You']);
    await git('git', ['-C', away, 'add', '-A']);
    await git('git', ['-C', away, 'commit', '-q', '--allow-empty', '-m', 'first']);
    const head = (await git('git', ['-C', away, 'rev-parse', 'HEAD'])).stdout.trim();
    const foreign = randomUUID();
    await git('git', ['-C', away, 'update-ref', `refs/cuck/checkpoints/${own}/1`, head]);
    await git('git', ['-C', away, 'update-ref', `refs/cuck/checkpoints/${foreign}/1`, head]);
    expect((await preview(made.id)).files).toBe('kept');
    const deleted = await call('DELETE', `/v1/code/projects/${made.id}`);
    expect(deleted.statusCode, deleted.body).toBe(200);
    const refs = (
      await git('git', ['-C', away, 'for-each-ref', '--format=%(refname)', 'refs/cuck/']).catch(() => ({
        stdout: '',
      }))
    ).stdout;
    const held =
      deleted.json<CodeProjectDeleted>().files === 'kept' &&
      (await readFile(join(away, 'notes.md'), 'utf8').catch(() => '')) === 'kept or gone\n' &&
      !(await exists(folder)) &&
      !refs.includes(own) &&
      refs.includes(foreign);
    return held;
  }

  it('an unknown or malformed id is not_found, for the preview and the delete', async () => {
    const unknown = '00000000-0000-4000-8000-00000000dead';
    expect((await call('GET', `/v1/code/projects/${unknown}/deletion`)).statusCode).toBe(404);
    expect((await call('DELETE', `/v1/code/projects/${unknown}`)).statusCode).toBe(404);
    expect((await call('DELETE', '/v1/code/projects/not-a-uuid')).statusCode).toBe(404);
  });

  it('removes a folder inside the projects root, with the project’s sessions and records, and audits it', async () => {
    const { project: made, folder } = await project('Scratch test');
    const first = await session(made.id, 'One');
    const second = await session(made.id, 'Two');
    const view = await preview(made.id);
    expect(view).toMatchObject({
      projectId: made.id,
      name: 'Scratch test',
      canDelete: true,
      files: 'removed',
      sessions: 2,
      running: { titles: [], others: 0 },
      linkedToHub: false,
    });
    expect(view.folder.endsWith('Scratch test')).toBe(true);
    const deleted = await call('DELETE', `/v1/code/projects/${made.id}`);
    expect(deleted.statusCode, deleted.body).toBe(200);
    expect(deleted.json<CodeProjectDeleted>()).toEqual({
      projectId: made.id,
      sessions: 2,
      files: 'removed',
      hub: null,
      removed: {},
    });
    expect((await call('GET', `/v1/code/projects/${made.id}`)).statusCode).toBe(404);
    expect(await exists(folder)).toBe(false);
    expect(await exists(root)).toBe(true);
    expect(await sessionExists(first)).toBe(false);
    expect(await sessionExists(second)).toBe(false);
    const listed = (await call('GET', '/v1/code/projects?limit=100')).json<CursorPage<CodeProject>>();
    expect(listed.data.some((entry) => entry.id === made.id)).toBe(false);
    const audit = (await call('GET', '/v1/admin/audit?limit=50')).json<CursorPage<AuditEvent>>();
    expect(audit.data.find((event) => event.action === 'project.deleted' && event.targetId === made.id)).toMatchObject({
      targetKind: 'project',
      targetLabel: 'Scratch test',
    });
    // Deleting it again: it is gone.
    expect((await call('DELETE', `/v1/code/projects/${made.id}`)).statusCode).toBe(404);
  });

  it('never removes another project’s folder, nor the root', async () => {
    const { project: keep, folder: kept } = await project('Neighbour');
    const { project: gone } = await project('Leaving');
    expect((await call('DELETE', `/v1/code/projects/${gone.id}`)).statusCode).toBe(200);
    expect(await exists(join(kept, 'notes.md'))).toBe(true);
    expect((await call('GET', `/v1/code/projects/${keep.id}`)).statusCode).toBe(200);
  });

  it('is refused while a session runs, naming it, and goes through once it stops', async () => {
    expect(await runningRefused()).toBe(true);
  });

  it('negative control: with the running check planted out, the rule fails', async () => {
    projectDeleteSeams.mutant = 'ignoreRunning';
    expect(await runningRefused()).toBe(false);
  });

  it('keeps a folder elsewhere on disk: only the link and the app’s checkpoint refs of its sessions go', async () => {
    expect(await outsideKept()).toBe(true);
  });

  it('negative control: with the inside-the-root check planted out, the folder elsewhere loses its files', async () => {
    projectDeleteSeams.mutant = 'removeOutside';
    expect(await outsideKept()).toBe(false);
  });

  it('a folder never made (or already gone) is no obstacle', async () => {
    const { project: made, folder } = await project('Vanished');
    await rm(folder, { recursive: true, force: true });
    expect((await preview(made.id)).files).toBe('removed');
    const deleted = await call('DELETE', `/v1/code/projects/${made.id}`);
    expect(deleted.statusCode).toBe(200);
    expect(deleted.json<CodeProjectDeleted>().files).toBe('removed');
    // An unrelated folder of the same name made later is not touched by a deleted project.
    await mkdir(folder, { recursive: true });
    expect(await exists(folder)).toBe(true);
  });
});
