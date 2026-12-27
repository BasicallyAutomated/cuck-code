/**
 * The Shared files listing over HTTP (A4g.9), in local mode (SQLite, git and the checks on this machine): no shared
 * file at first; once two agents open one through their co-edit tools and one edits inside its claim, `GET
 * …/shared-files` shows both agents, the claim and the revision ahead of the disk, and `…/shared-files/file` answers its
 * text. A file nobody shares is `not_found`; a project the caller cannot see is `not_found` too.
 */
import { FIXTURE_FOLDER } from '../../../tests/fixtures/brands/project-folder.ts';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { CodeProject, CodeSharedFileDetail, CodeSharedFileList } from '../../../src/api/contract/index.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { LOCAL_ORG_ID } from '../auth/local.ts';
import { projectsRoot } from '../storage/module.ts';
import { folderOfProject } from '../project-folders/folder.ts';
import { coEditToolPort } from './tool-port.ts';
import { coEditingOf } from './workspace.ts';

let t: TestServer;
let project: CodeProject;

beforeAll(async () => {
  t = await testServer({ PROJECT_FOLDER: FIXTURE_FOLDER });
  const created = await t.request('POST', '/v1/code/projects', {
    body: { name: 'Shared', source: { kind: 'sample' } },
  });
  expect(created.statusCode).toBe(200);
  project = created.json<CodeProject>();
});

afterAll(async () => {
  await t.close();
});

describe('the co-editing module', () => {
  it('lists the files agents share, their claims and how far the copy is ahead of the disk', async () => {
    const base = `/v1/code/projects/${project.id}/shared-files`;
    const empty = await t.request('GET', base);
    expect(empty.statusCode).toBe(200);
    expect(empty.json<CodeSharedFileList>().data).toEqual([]);

    const services = t.built.services;
    const root = await projectsRoot(services);
    // The project's own folder (L.14: `<root>/<its readable name>`).
    const dir = (await folderOfProject(services, project.id)) ?? '';
    expect(dir).toBe(path.join(root, 'Shared'));
    const place = { id: project.id, scope: 'org' as const, orgId: LOCAL_ORG_ID, ownerId: null };
    const coEditing = coEditingOf(services);
    await coEditing.attach({ id: project.id, name: project.name, place, settings: project.settings, dir });
    const port = coEditToolPort(coEditing.service, {
      projectId: project.id,
      agentOf: (id) => ({ id, name: id === 'sess-a' ? 'Ann' : 'Bo', featureId: 'feature-readme' }),
    });
    const opened = await port.open('sess-a', 'README.md');
    await port.open('sess-b', 'README.md');
    const first = opened.text.split('\n')[0] ?? '';
    const { claim } = await port.claim('sess-a', { path: 'README.md', excerpt: first, note: 'title' });
    await port.edit('sess-a', { path: 'README.md', claimId: claim.id, oldText: first, newText: `${first} (shared)` });

    const listed = await t.request('GET', base);
    expect(listed.statusCode).toBe(200);
    expect(listed.json<CodeSharedFileList>().data).toMatchObject([
      {
        path: 'README.md',
        featureId: 'feature-readme',
        revision: 1,
        writtenRevision: 0,
        participants: [{ agentId: 'sess-a', name: 'Ann' }, { agentId: 'sess-b' }],
        claims: [{ agentId: 'sess-a', startLine: 1, note: 'title' }],
      },
    ]);
    const one = await t.request('GET', `${base}/file?path=README.md`);
    expect(one.statusCode).toBe(200);
    expect(one.json<CodeSharedFileDetail>().text.startsWith(`${first} (shared)`)).toBe(true);
    // Nothing reached the disk: the copy writes it only when an agent releases with `write` or `commit`.
    expect((await readFile(path.join(dir, 'README.md'), 'utf8')).startsWith(`${first} (shared)`)).toBe(false);

    // The checks after the edit ran (README.md reaches no test through the graph: every test of the sample runs).
    await coEditing.service.get(project.id, 'README.md')?.settled();
    const checked = (await t.request('GET', base)).json<CodeSharedFileList>().data[0]?.lastCheck;
    expect(checked).toMatchObject({ revision: 1, covers: [1], tests: { files: null } });
    expect((await t.request('GET', `${base}/file?path=nobody.md`)).statusCode).toBe(404);
    expect(
      (await t.request('GET', `/v1/code/projects/00000000-0000-4000-8000-000000000000/shared-files`)).statusCode,
    ).toBe(404);
  });
});
