/**
 * Online repositories against a real Git server (git's own `http-backend` behind Basic sign-in, on this machine) and a
 * real project: the story they are for. A person has their own version of an app; the app's makers publish a new one;
 * the person merges it in and pushes the result to their own copy.
 */
import { execFile, spawn } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type {
  CodeProject,
  OnlineRepo,
  OnlineRepoMergeResult,
  OnlineReposData,
} from '../../../src/api/contract/index.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { LOCAL_MODULES } from '../index.ts';
import { folderOfProject } from '../project-folders/folder.ts';
import { createOnlineReposModule } from './module.ts';

const run = promisify(execFile);
const TOKEN = 'token-of-the-person-42';
const ID = ['-c', 'user.name=Maker', '-c', 'user.email=maker@example.com', '-c', 'commit.gpgsign=false'];
const git = async (cwd: string, ...args: string[]): Promise<string> =>
  (await run('git', [...ID, ...args], { cwd })).stdout.trim();

/** git's CGI: `/public/…` reads for anyone, `/private/…` needs the token, for reading and writing. */
async function gitServer(root: string): Promise<Server> {
  const backend = path.join(await git(root, '--exec-path'), 'git-http-backend');
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://x');
    const wanted = `Basic ${Buffer.from(`git:${TOKEN}`).toString('base64')}`;
    if (url.pathname.startsWith('/private/') && req.headers.authorization !== wanted) {
      res.writeHead(401, { 'www-authenticate': 'Basic realm="git"' }).end();
      return;
    }
    const cgi = spawn(backend, [], {
      env: {
        PATH: process.env['PATH'],
        GIT_PROJECT_ROOT: root,
        GIT_HTTP_EXPORT_ALL: '1',
        PATH_INFO: url.pathname,
        QUERY_STRING: url.search.slice(1),
        REQUEST_METHOD: req.method,
        CONTENT_TYPE: req.headers['content-type'] ?? '',
        HTTP_CONTENT_ENCODING: req.headers['content-encoding'] ?? '',
        GIT_PROTOCOL: String(req.headers['git-protocol'] ?? ''),
        ...(url.pathname.startsWith('/private/') ? { REMOTE_USER: 'git' } : {}),
      },
    });
    req.pipe(cgi.stdin);
    const out: Buffer[] = [];
    cgi.stdout.on('data', (chunk: Buffer) => out.push(chunk));
    cgi.on('close', () => {
      const all = Buffer.concat(out);
      const end = all.indexOf('\r\n\r\n');
      const headers = Object.fromEntries(
        all
          .subarray(0, end)
          .toString()
          .split('\r\n')
          .map((line) => line.split(/: (.*)/s).slice(0, 2)),
      ) as Record<string, string>;
      const status = Number.parseInt(headers['Status'] ?? '200', 10);
      delete headers['Status'];
      res.writeHead(status, headers).end(all.subarray(end + 4));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return server;
}

describe('online repositories', () => {
  let t: TestServer;
  let root: string;
  let server: Server;
  let base: string;
  let maker: string;
  let dir: string;
  let project: CodeProject;

  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- a JSON reply's type is the caller's to assert
  const call = async <T>(method: string, route = '', body?: unknown): Promise<{ status: number; body: T }> => {
    const response = await t.request(method, `/v1/code/projects/${project.id}/online-repos${route}`, {
      ...(body === undefined ? {} : { body }),
    });
    return { status: response.statusCode, body: response.json<T>() };
  };
  const add = async (name: string, url: string, credentialSecret: string | null = null): Promise<OnlineRepo> => {
    const made = await call<OnlineRepo>('POST', '', { name, url, branch: 'main', credentialSecret });
    expect(made.status, JSON.stringify(made.body)).toBe(200);
    return made.body;
  };
  /** The makers publish a version: `files` as they now are. */
  const publish = async (message: string, files: Readonly<Record<string, string>>): Promise<string> => {
    for (const [file, text] of Object.entries(files)) await writeFile(path.join(maker, file), text);
    await git(maker, 'add', '-A');
    await git(maker, 'commit', '-qm', message);
    await git(maker, 'push', '-q', path.join(root, 'public', 'app.git'), 'main');
    return git(maker, 'rev-parse', 'HEAD');
  };
  const mine = async (message: string, file: string, text: string): Promise<void> => {
    await writeFile(path.join(dir, file), text);
    await git(dir, 'add', '-A');
    await git(dir, 'commit', '-qm', message);
  };

  beforeAll(async () => {
    root = await mkdtemp(path.join(os.tmpdir(), 'online-repos-'));
    for (const repo of ['public/app.git', 'private/mine.git'])
      await git(root, 'init', '-q', '--bare', '-b', 'main', path.join(root, repo));
    server = await gitServer(root);
    base = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;
    maker = path.join(root, 'maker');
    await git(root, 'init', '-q', '-b', 'main', maker);
    await publish('Version 1', { 'app.txt': 'one\ntwo\nthree\n', 'look.txt': 'grey\n' });

    const modules = LOCAL_MODULES.map((module) =>
      module.id === 'online-repos' ? createOnlineReposModule({ allowHttp: true, allowPrivate: true }) : module,
    );
    t = await testServer({ PROJECTS_ROOT: path.join(root, 'projects') }, modules);
    const created = await t.request('POST', '/v1/code/projects', { body: { name: 'mine', source: { kind: 'empty' } } });
    project = created.json<CodeProject>();
    dir = (await folderOfProject(t.built.services, project.id)) ?? '';
    expect(created.statusCode, created.body).toBe(200);
    await mkdir(dir, { recursive: true });
    // The project starts as the makers' version 1, with their history.
    await rm(path.join(dir, '.git'), { recursive: true, force: true });
    await git(dir, 'init', '-q', '-b', 'main');
    await git(dir, 'pull', '-q', path.join(root, 'public', 'app.git'), 'main');
    const secret = await t.request('PUT', `/v1/code/projects/${project.id}/secrets/MY_GIT_TOKEN`, {
      body: { value: TOKEN },
    });
    expect(secret.statusCode, secret.body).toBeLessThan(300);
  }, 120_000);

  afterAll(async () => {
    await t.close();
    server.close();
    await rm(root, { recursive: true, force: true });
  });

  it('merges a new version into the person’s own, and pushes the result to their copy', async () => {
    await mine('My colours', 'look.txt', 'red\n');
    const upstream = await add('The app', `${base}/public/app.git`);
    expect(upstream).toMatchObject({ checkedAt: null, incoming: null, commits: [] });

    const version2 = await publish('Version 2', { 'app.txt': 'one\ntwo\nthree\nfour\n' });
    const checked = await call<OnlineRepo>('POST', `/${upstream.id}/check`);
    expect(checked.body).toMatchObject({ incoming: 1, outgoing: 1, conflicts: [], unrelated: false });
    expect(checked.body.commits).toMatchObject([{ sha: version2, title: 'Version 2' }]);
    // Checking changed no file.
    expect(await readFile(path.join(dir, 'app.txt'), 'utf8')).toBe('one\ntwo\nthree\n');

    const merged = await call<OnlineRepoMergeResult>('POST', `/${upstream.id}/merge`);
    expect(merged.body).toMatchObject({ outcome: 'merged', files: [], repo: { incoming: 0, outgoing: 2 } });
    expect(await readFile(path.join(dir, 'app.txt'), 'utf8')).toBe('one\ntwo\nthree\nfour\n');
    expect(await readFile(path.join(dir, 'look.txt'), 'utf8')).toBe('red\n');
    expect(await git(dir, 'log', '-1', '--format=%s %ae')).not.toContain(t.local.email);
    expect((await call<OnlineRepoMergeResult>('POST', `/${upstream.id}/merge`)).body.outcome).toBe('up-to-date');

    const own = await add('My copy', `${base}/private/mine.git`, 'MY_GIT_TOKEN');
    const pushed = await call<OnlineRepo>('POST', `/${own.id}/push`);
    expect(pushed.status, JSON.stringify(pushed.body)).toBe(200);
    expect(pushed.body).toMatchObject({ incoming: 0, outgoing: 0 });
    expect(await git(path.join(root, 'private', 'mine.git'), 'rev-parse', 'main')).toBe(
      await git(dir, 'rev-parse', 'HEAD'),
    );
    expect(await readFile(path.join(dir, '.git', 'config'), 'utf8')).not.toContain(TOKEN);
  });

  it('stops before a conflict and changes nothing, with the version there to merge by hand', async () => {
    await mine('My first line', 'app.txt', 'mine\ntwo\nthree\nfour\n');
    await publish('Version 3', { 'app.txt': 'theirs\ntwo\nthree\nfour\n' });
    const [upstream] = (await call<OnlineReposData>('GET')).body.repos;
    const before = await git(dir, 'rev-parse', 'HEAD');
    const result = await call<OnlineRepoMergeResult>('POST', `/${upstream?.id ?? ''}/merge`);
    expect(result.body).toMatchObject({ outcome: 'conflicts', files: ['app.txt'] });
    expect(await git(dir, 'rev-parse', 'HEAD')).toBe(before);
    expect(await git(dir, 'status', '--porcelain')).toBe('');
    // What the card tells a session to run, with no network: git meets the same conflict there.
    await expect(git(dir, 'merge', result.body.repo.ref)).rejects.toThrow();
    await writeFile(path.join(dir, 'app.txt'), 'both\ntwo\nthree\nfour\n');
    await git(dir, 'commit', '-qam', 'Merge version 3');
    expect((await call<OnlineRepo>('POST', `/${upstream?.id ?? ''}/check`)).body.incoming).toBe(0);
  });

  it('never writes over work that is not committed', async () => {
    await publish('Version 4', { 'new.txt': 'theirs\n' });
    await writeFile(path.join(dir, 'new.txt'), 'mine, not committed\n');
    const [upstream] = (await call<OnlineReposData>('GET')).body.repos;
    const result = await call<OnlineRepoMergeResult>('POST', `/${upstream?.id ?? ''}/merge`);
    expect(result.body).toMatchObject({ outcome: 'unsaved', files: ['new.txt'] });
    expect(await readFile(path.join(dir, 'new.txt'), 'utf8')).toBe('mine, not committed\n');
    await rm(path.join(dir, 'new.txt'));
  });

  it('answers in words when the other side says no, and never with the token', async () => {
    const closed = await add('Closed', `${base}/private/other.git`);
    const check = await call<{ error?: { message?: string } }>('POST', `/${closed.id}/check`);
    expect(check.status).toBe(400);
    expect(JSON.stringify(check.body)).toContain('did not answer as a public repository');
    // No secret: read only.
    expect((await call('POST', `/${closed.id}/push`)).status).toBe(400);

    const own = (await call<OnlineReposData>('GET')).body.repos.find((repo) => repo.name === 'My copy');
    // Someone else pushed to the copy meanwhile.
    const other = path.join(root, 'other');
    await git(root, 'clone', '-q', path.join(root, 'private', 'mine.git'), other);
    await writeFile(path.join(other, 'x.txt'), 'x\n');
    await git(other, 'add', '-A');
    await git(other, 'commit', '-qm', 'Elsewhere');
    await git(other, 'push', '-q');
    const refused = await call('POST', `/${own?.id ?? ''}/push`);
    expect(refused.status).toBe(409);
    expect(JSON.stringify(refused.body)).toContain('Merge them first');
    expect(JSON.stringify(refused.body)).not.toContain(TOKEN);
  });

  it('refuses an address that is not a public https one, and a secret the project does not have', async () => {
    const strict = createOnlineReposModule();
    expect(strict.id).toBe('online-repos');
    for (const url of ['file:///etc', 'ssh://git@example.com/a.git', `http://git:${TOKEN}@127.0.0.1/a.git`]) {
      const made = await call('POST', '', { name: 'x', url, branch: 'main', credentialSecret: null });
      expect(made.status, url).toBe(400);
    }
    const body = { name: 'x', url: `${base}/public/x.git`, branch: 'main', credentialSecret: 'NOT_THERE' };
    expect((await call('POST', '', body)).status).toBe(400);
    expect((await call('POST', '', { ...body, credentialSecret: null, branch: '--upload-pack=x' })).status).toBe(400);
  });

  it('forgets a repository, and keeps what was merged from it', async () => {
    const before = await git(dir, 'rev-parse', 'HEAD');
    const [upstream] = (await call<OnlineReposData>('GET')).body.repos;
    expect((await call('DELETE', `/${upstream?.id ?? ''}`)).body).toEqual({ removed: true });
    expect((await call('POST', `/${upstream?.id ?? ''}/check`)).status).toBe(404);
    expect(await git(dir, 'rev-parse', 'HEAD')).toBe(before);
    expect(await git(dir, 'for-each-ref', upstream?.ref ?? 'x')).toBe('');
  });
});
