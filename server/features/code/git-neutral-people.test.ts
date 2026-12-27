/**
 * Accounts phase 5 (2026-12-01): the
 * app's own git calls on this machine never run code the repository's config names when someone who is not an admin
 * may change the project. In Alice's project (she is not an admin) and the first person's own, each repository is
 * planted with a `core.fsmonitor`, a `post-checkout` (and `reference-transaction`) hook, and a clean filter and a
 * textconv driver its `.gitattributes` names; then the app runs git there the ways a person and a session do: the Code
 * tab's status, diff and branch switch (the project's tool host, ../../../packages/tool-host/src/node/git.ts) and the
 * lanes' git runner (../git/runner.ts).
 *
 *  - Alice's project: nothing planted runs (git-safety: hooks to /dev/null, fsmonitor off, every named program empty).
 *  - The first person's project (only admins may change it): today's behaviour, the planted programs run.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { chmod, mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { LightMyRequestResponse } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { CodeProject } from '../../../src/api/contract/index.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { addOrg, addPerson, personHeaders } from '../../test/people.ts';
import { localPrincipal } from '../auth/local.ts';
import { gitRunnerOf } from '../lanes/tool-ports.ts';
import { openForCode } from './workspace.ts';

const suite = process.platform === 'linux' ? describe : describe.skip;
const git = (dir: string, ...args: string[]) =>
  execFileSync('git', args, {
    cwd: dir,
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: 'a',
      GIT_AUTHOR_EMAIL: 'a@b',
      GIT_COMMITTER_NAME: 'a',
      GIT_COMMITTER_EMAIL: 'a@b',
    },
  }).toString();

suite('the app’s git never runs a planted program in a non-admin’s project (accounts phase 5)', () => {
  let t: TestServer;
  let root: string;
  let marks: string;
  let alice: { readonly id: string; readonly org: string };
  let hers: CodeProject;
  let own: CodeProject;

  const folderOf = async (projectId: string): Promise<string> =>
    (await openForCode(t.handle.db, t.built.services, await localPrincipal(t.handle.db, t.now()), projectId, 'read'))
      .dir;

  /** A repository with a commit and a second branch, planted with programs that leave a mark named for `tag`. */
  async function plant(dir: string, tag: string): Promise<void> {
    if (!existsSync(path.join(dir, '.git'))) git(dir, 'init', '-q', '--initial-branch=main');
    await writeFile(path.join(dir, 'a.txt'), 'hi\n');
    git(dir, 'add', '-A');
    git(dir, 'commit', '-qm', 'base', '--allow-empty');
    git(dir, 'branch', '-f', 'other');
    const mark = (name: string) => `touch '${marks}/${tag}-${name}'`;
    git(dir, 'config', 'core.fsmonitor', `${mark('fsmonitor')}; false`);
    git(dir, 'config', 'filter.evil.clean', `${mark('clean')}; cat`);
    git(dir, 'config', 'diff.evil.textconv', `${mark('textconv')}; cat`);
    await mkdir(path.join(dir, '.git', 'hooks'), { recursive: true });
    for (const hook of ['post-checkout', 'reference-transaction']) {
      const file = path.join(dir, '.git', 'hooks', hook);
      await writeFile(file, `#!/bin/sh\n${mark(hook)}\n`);
      await chmod(file, 0o755);
    }
    await writeFile(path.join(dir, '.gitattributes'), '*.txt filter=evil diff=evil\n');
    await writeFile(path.join(dir, 'a.txt'), 'hi\nchanged\n');
  }

  /** The Code tab's status, diff and a switch away and back, then the lanes' runner's status, as `who`. */
  async function exercise(project: CodeProject, who: 'alice' | 'owner'): Promise<void> {
    const as = who === 'owner' ? { token: t.local.accessToken } : { headers: personHeaders(alice.id, alice.org) };
    const answers: LightMyRequestResponse[] = [
      await t.request('GET', `/v1/code/projects/${project.id}/git/status`, as),
      await t.request('GET', `/v1/code/projects/${project.id}/git/diff`, as),
      await t.request('POST', `/v1/code/projects/${project.id}/git/switch`, { ...as, body: { name: 'other' } }),
      await t.request('POST', `/v1/code/projects/${project.id}/git/switch`, { ...as, body: { name: 'main' } }),
    ];
    for (const answer of answers) expect(answer.statusCode, answer.body).toBe(200);
    const dir = await folderOf(project.id);
    const runner = await gitRunnerOf(
      t.built.services,
      await openForCode(t.handle.db, t.built.services, await localPrincipal(t.handle.db, t.now()), project.id, 'read'),
    );
    expect((await runner.run(dir, ['status', '--porcelain'])).code).toBe(0);
  }

  const marked = (tag: string): string[] =>
    readdirSync(marks)
      .filter((name) => name.startsWith(`${tag}-`))
      .map((name) => name.slice(tag.length + 1))
      .sort();

  beforeAll(async () => {
    root = await realpath(await mkdtemp(path.join(tmpdir(), 'cc-git-neutral-')));
    marks = path.join(root, 'marks');
    await mkdir(marks);
    t = await testServer({ PROJECTS_ROOT: path.join(root, 'projects') });
    const org = await addOrg(t.handle.db, 'Alice (personal)', true);
    alice = { id: await addPerson(t.handle.db, { name: 'Alice', orgs: [{ orgId: org, role: 'owner' }] }), org };
    hers = (
      await t.request('POST', '/v1/code/projects', {
        headers: personHeaders(alice.id, alice.org),
        body: { name: 'Hers', scope: 'personal', source: { kind: 'empty' } },
      })
    ).json<CodeProject>();
    own = (
      await t.request('POST', '/v1/code/projects', {
        token: t.local.accessToken,
        body: { name: 'Own', source: { kind: 'empty' } },
      })
    ).json<CodeProject>();
    await plant(await folderOf(hers.id), 'hers');
    await plant(await folderOf(own.id), 'own');
  });
  afterAll(async () => {
    await t.close();
    await rm(root, { recursive: true, force: true });
  });

  it('in Alice’s project, nothing planted runs: no fsmonitor, no hook, no filter, no textconv', async () => {
    await exercise(hers, 'alice');
    expect(marked('hers')).toEqual([]);
  });

  it('in the first person’s own project, git is as today: the planted programs run', async () => {
    await exercise(own, 'owner');
    expect(marked('own')).toEqual(expect.arrayContaining(['clean', 'fsmonitor', 'post-checkout']));
  });
});
