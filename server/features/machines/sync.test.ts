/**
 * verify-machines: sync and collect (A3.5), end to end — the real server on a port (both dialects, L.8), a real `cuck worker`
 * identity and worker side, real git on both ends. A lease's folder is cloned from a lane branch over the hub's
 * HTTPS, a commit made on the worker comes back as the collect, and the hub's git service (the single sink) refuses
 * every collect that breaks a commit rule, leaving the branch where it was. Transfers answer only their own token,
 * once; a planted symlink is never followed on either end; a Sandbox lease's git runs in its sandbox.
 */
import { FIXTURE_FOLDER } from '../../../tests/fixtures/brands/project-folder.ts';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { WorkerSide } from '../../../packages/tool-host/src/wire/worker.ts';
import { parseConfig } from '../../../runner/src/config.ts';
import { HostExecEngine } from '../../../runner/src/worker-mode/host-engine.ts';
import { WorkerRunner } from '../../../runner/src/worker-mode/index.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { localGitRunner } from '../git/runner.ts';
import { CuckGitService } from '../git/service.ts';
import { enableForOwner, ownerOf, pairedWorker as pair, REMOTE, type Fixture } from './fixture.ts';
import { toolAudit } from './leases.ts';
import { machineSyncOf, machinesOf } from './module.ts';
import type { MachinesTables } from './repo.ts';
import type { MachinesService } from './service.ts';
import type { MachineSync } from './sync.ts';

const LANE = 'lane/docs';
const IDENTITY = {
  GIT_AUTHOR_NAME: 'Worker',
  GIT_AUTHOR_EMAIL: 'worker@example.com',
  GIT_COMMITTER_NAME: 'Worker',
  GIT_COMMITTER_EMAIL: 'worker@example.com',
};
const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', args, { cwd, encoding: 'utf8', env: { ...process.env, ...IDENTITY } }).trim();

const suite =
  process.platform === 'win32'
    ? (name: string, fn: () => void) => describe.skip(name, fn)
    : (name: string, fn: () => void) => describe(name, fn);
suite(`verify-machines: sync and collect`, () => {
  let t: TestServer;
  let hub: string;
  let root: string;
  let machines: MachinesService;
  let sync: MachineSync;
  const sides: WorkerSide[] = [];
  const runners: WorkerRunner[] = [];
  const temps: string[] = [];
  const db = () => t.built.services.db.$extendTables<MachinesTables>();
  const fixture = (): Fixture => ({ t, hub, root, machines, sides });

  /** A project repository on the hub: `main`, and the lane one commit ahead of it (not checked out). */
  async function hubRepo(): Promise<{ dir: string; service: CuckGitService; head: string }> {
    const dir = await realpath(await mkdtemp(path.join(tmpdir(), 'cc-sync-hub-')));
    temps.push(dir);
    git(dir, 'init', '-q', '-b', 'main');
    await writeFile(path.join(dir, 'README.md'), '# project\n');
    git(dir, 'add', '-A');
    git(dir, 'commit', '-qm', 'chore: start');
    git(dir, 'checkout', '-qb', LANE);
    await writeFile(path.join(dir, 'docs.md'), 'lane work\n');
    git(dir, 'add', '-A');
    git(dir, 'commit', '-qm', 'docs: the lane starts');
    const head = git(dir, 'rev-parse', 'HEAD');
    git(dir, 'checkout', '-q', 'main');
    const service = new CuckGitService({
      runner: localGitRunner({ env: { PATH: process.env['PATH'] ?? '', HOME: dir } }),
      repoRoot: dir,
      worktreesDir: path.join(dir, FIXTURE_FOLDER, 'worktrees'),
      person: null,
      runHooks: false,
    });
    return { dir, service, head };
  }

  function runner(engine: HostExecEngine): WorkerRunner {
    const uid = process.getuid?.() ?? 1000;
    const made = new WorkerRunner({
      config: parseConfig({
        runnerId: 'sync-runner',
        hubUrl: 'ws://127.0.0.1:1/unused',
        socketPath: '/nonexistent.sock',
        projectRoot: root,
        sandboxUid: uid,
        sandboxGid: uid,
        images: { base: `alpine@sha256:${'3'.repeat(64)}` },
        profiles: { small: { image: 'base', memoryMiB: 256, cpus: 1, pids: 128, tmpMiB: 16 } },
        idleStopSeconds: 60,
      }),
      engine,
      realRoot: root,
    });
    runners.push(made);
    return made;
  }

  /** A paired, opted-in worker and a lease on a fresh project folder in the runner's layout. */
  async function lease(
    email: string,
    level: 'direct' | 'sandbox' = 'direct',
    options: { engine?: HostExecEngine; fetch?: typeof fetch } = {},
  ) {
    const owner = { userId: await ownerOf(t, email) };
    const sandboxes = options.engine === undefined ? null : runner(options.engine);
    const { machineId } = await pair(fixture(), owner.userId, REMOTE, sandboxes, options.fetch);
    const actor = { userId: owner.userId, serverAdmin: false };
    await enableForOwner(machines, machineId, actor);
    const folder = path.join(root, 'server', randomUUID());
    await mkdir(folder, { recursive: true });
    const host = await machines.startLease(actor, {
      machineId,
      level,
      purpose: 'sync',
      root: folder,
      mode: 'acceptEdits',
      onPermission: () => Promise.resolve('allow_once'),
    });
    return { actor, host, folder, machineId };
  }

  beforeAll(async () => {
    Object.assign(process.env, IDENTITY);
    t = await testServer();
    await t.built.app.listen({ port: 0, host: '127.0.0.1' });
    hub = `http://127.0.0.1:${String((t.built.app.server.address() as AddressInfo).port)}`;
    root = await realpath(await mkdtemp(path.join(tmpdir(), 'cc-sync-')));
    const service = machinesOf(t.built.services);
    const syncing = machineSyncOf(t.built.services);
    if (service === undefined || syncing === undefined) throw new Error('the machines module is not ready');
    machines = service;
    sync = syncing;
  });
  afterAll(async () => {
    for (const side of sides) await side.close();
    for (const made of runners) made.close();
    await t.close();
    await rm(root, { recursive: true, force: true });
    for (const dir of temps) await rm(dir, { recursive: true, force: true });
  });

  it('a Direct lease’s folder is cloned from the lane; a commit made through the lease comes back as the collect', async () => {
    const repo = await hubRepo();
    const { actor, host, folder } = await lease('syncer@example.com');
    expect(await sync.sync(actor, host.lease.id, { git: repo.service, branch: LANE })).toEqual({ head: repo.head });
    expect(git(folder, 'rev-parse', 'HEAD')).toBe(repo.head);
    expect(git(folder, 'branch', '--show-current')).toBe(LANE);
    expect(await readFile(path.join(folder, 'docs.md'), 'utf8')).toBe('lane work\n');
    expect(git(folder, 'status', '--porcelain')).toBe(''); // the bundle is gone, nothing left in the tree

    const wrote = await host.call({
      id: 'w',
      tool: 'fs.write',
      input: { path: 'notes.md', content: 'from the worker\n' },
    });
    expect(wrote.ok).toBe(true);
    const committed = await host.call({
      id: 'c',
      tool: 'git.commit',
      input: { message: 'docs: notes from the worker' },
    });
    expect(committed.ok).toBe(true);
    const workerHead = git(folder, 'rev-parse', 'HEAD');

    const collected = await sync.collect(actor, host.lease.id, { git: repo.service, branch: LANE, base: repo.head });
    expect(collected).toEqual({ head: workerHead, commits: [workerHead] });
    expect(git(repo.dir, 'rev-parse', LANE)).toBe(workerHead);
    expect(git(repo.dir, 'show', `${LANE}:notes.md`)).toBe('from the worker');
    // Nothing collected twice; nothing left behind on the hub (bundles, quarantine refs).
    expect(await sync.collect(actor, host.lease.id, { git: repo.service, branch: LANE, base: workerHead })).toEqual({
      head: workerHead,
      commits: [],
    });
    expect(await readdir(path.join(repo.dir, '.git', 'cuck-transfers'))).toEqual([]);
    expect(git(repo.dir, 'for-each-ref', 'refs/cuck/')).toBe('');
    expect((await toolAudit(db(), host.lease.id)).map((row) => [row.tool, row.target, row.ok])).toEqual([
      ['sync.clone', LANE, true],
      ['fs.write', 'notes.md', true],
      ['git.commit', null, true],
      ['sync.collect', LANE, true],
      ['sync.collect', LANE, true],
    ]);
  });

  it('a collect that breaks a commit rule is refused and the hub’s branch stays where it was', async () => {
    const repo = await hubRepo();
    const { actor, host, folder } = await lease('refused@example.com');
    await sync.sync(actor, host.lease.id, { git: repo.service, branch: LANE });
    const collect = (branch = LANE) =>
      sync.collect(actor, host.lease.id, { git: repo.service, branch, base: repo.head });
    const commitOnWorker = async (file: string, content: string, message: string) => {
      await writeFile(path.join(folder, file), content);
      git(folder, 'add', '-A');
      git(folder, 'commit', '-qm', message);
    };
    const reset = () => git(folder, 'reset', '-q', '--hard', repo.head);
    const unchanged = () => {
      expect(git(repo.dir, 'rev-parse', LANE)).toBe(repo.head);
      expect(git(repo.dir, 'for-each-ref', 'refs/cuck/')).toBe('');
    };

    await commitOnWorker('a.md', 'a\n', 'did some stuff');
    await expect(collect()).rejects.toMatchObject({ code: 'invalid_message' });
    unchanged();

    reset();
    // A secret added and removed again is still in the history: each commit is scanned, not the sum.
    await commitOnWorker('config.txt', `key=${'AKIA'.concat('Q'.repeat(16))}\n`, 'feat: add the config');
    await commitOnWorker('config.txt', 'key=\n', 'fix: drop the key');
    await expect(collect()).rejects.toMatchObject({ code: 'secret_found' });
    unchanged();

    reset();
    git(folder, 'commit', '-q', '--amend', '-m', 'docs: the lane, rewritten');
    await expect(collect()).rejects.toMatchObject({ code: 'conflict' });
    unchanged();

    reset();
    await commitOnWorker('b.md', 'b\n', 'docs: b');
    git(folder, 'branch', '-f', 'main', 'HEAD'); // the worker offers its work as `main`
    await expect(collect('main')).rejects.toMatchObject({ code: 'protected_branch' });
    unchanged();
    const main = git(repo.dir, 'rev-parse', 'main');
    git(repo.dir, 'update-ref', `refs/heads/${LANE}`, main); // the hub's lane moved since the sync
    await expect(collect()).rejects.toMatchObject({ code: 'stale' });
    expect(git(repo.dir, 'rev-parse', LANE)).toBe(main);
    git(repo.dir, 'update-ref', `refs/heads/${LANE}`, repo.head);
    expect((await collect()).commits).toHaveLength(1); // the same work, once the rules hold
  });

  it('a transfer answers only its own token, only while it runs; a second clone and a stranger are refused', async () => {
    const repo = await hubRepo();
    const probes: number[] = [];
    const seen: { url: string; authorization: string | null }[] = [];
    const spy: typeof fetch = async (input, init) => {
      const url = input instanceof Request ? input.url : String(input);
      seen.push({ url, authorization: new Headers(init?.headers).get('authorization') });
      const forged = await fetch(url, { headers: { authorization: `Bearer ${'x'.repeat(43)}` } });
      probes.push(forged.status);
      return fetch(input, init);
    };
    const { actor, host, folder } = await lease('tokens@example.com', 'direct', { fetch: spy });
    await sync.sync(actor, host.lease.id, { git: repo.service, branch: LANE });
    expect(probes).toEqual([404]);
    const [used] = seen;
    expect(used?.url).toMatch(/\/v1\/machines\/transfers\/[A-Za-z0-9_-]+$/);
    const replay = await fetch(used?.url ?? '', { headers: { authorization: used?.authorization ?? '' } });
    expect(replay.status).toBe(404);

    // The folder holds a repository now: a clone never goes over it.
    await writeFile(path.join(folder, 'docs.md'), 'local edit\n');
    await expect(sync.sync(actor, host.lease.id, { git: repo.service, branch: LANE })).rejects.toThrow(
      /already holds a repository/,
    );
    expect(await readFile(path.join(folder, 'docs.md'), 'utf8')).toBe('local edit\n');
    // Someone else (server mode: local mode has nobody else) never syncs another's lease, a server admin included.
    await machines.endLease(host.lease.id, actor);
    await expect(sync.sync(actor, host.lease.id, { git: repo.service, branch: LANE })).rejects.toMatchObject({
      code: 'not_found',
    });
  });

  it('a download cut off mid-bundle resumes where it stopped; an upload part that failed is sent again', async () => {
    const repo = await hubRepo();
    const ranges: (string | null)[] = [];
    let cut = false;
    let failedParts = 0;
    const flaky: typeof fetch = async (input, init) => {
      if ((init?.method ?? 'GET') === 'PUT') {
        if (failedParts === 0) {
          failedParts += 1;
          throw new TypeError('fetch failed');
        }
        return fetch(input, init);
      }
      ranges.push(new Headers(init?.headers).get('range'));
      const response = await fetch(input, init);
      if (cut || response.body === null) return response;
      cut = true; // the link drops after the bundle's first ten bytes
      const reader = response.body.getReader();
      const first = await reader.read();
      await reader.cancel();
      const head = (first.value ?? new Uint8Array()).slice(0, 10);
      let pulls = 0;
      const dropped = new ReadableStream<Uint8Array>({
        pull(controller) {
          pulls += 1;
          if (pulls === 1) controller.enqueue(head);
          else controller.error(new Error('the link dropped'));
        },
      });
      return new Response(dropped, { status: response.status, headers: response.headers });
    };
    const { actor, host, folder } = await lease('flaky@example.com', 'direct', { fetch: flaky });
    expect(await sync.sync(actor, host.lease.id, { git: repo.service, branch: LANE })).toEqual({ head: repo.head });
    expect(ranges).toEqual([null, 'bytes=10-']);
    await writeFile(path.join(folder, 'late.md'), 'late\n');
    git(folder, 'add', '-A');
    git(folder, 'commit', '-qm', 'docs: after a bad link');
    const collected = await sync.collect(actor, host.lease.id, { git: repo.service, branch: LANE, base: repo.head });
    expect(failedParts).toBe(1);
    expect(git(repo.dir, 'rev-parse', LANE)).toBe(collected.head);
  });

  it('a Sandbox lease’s git runs in its sandbox, and a planted symlink is never followed on either end', async () => {
    const repo = await hubRepo();
    const engine = new HostExecEngine();
    const { actor, host, folder } = await lease('boxed@example.com', 'sandbox', { engine });
    await sync.sync(actor, host.lease.id, { git: repo.service, branch: LANE });
    expect(git(folder, 'rev-parse', 'HEAD')).toBe(repo.head);
    const gitInBox = () =>
      engine.execs
        .filter((exec) => exec.argv.includes('cc-git'))
        .map((exec) => exec.argv[exec.argv.indexOf('cc-git') + 1]);
    expect(gitInBox()).toEqual(expect.arrayContaining(['init', 'fetch', 'checkout']));

    await writeFile(path.join(folder, 'boxed.md'), 'boxed\n');
    git(folder, 'add', '-A');
    git(folder, 'commit', '-qm', 'docs: written in the sandbox');
    const collected = await sync.collect(actor, host.lease.id, { git: repo.service, branch: LANE, base: repo.head });
    expect(collected.commits).toHaveLength(1);
    expect(gitInBox()).toContain('bundle');

    // The sandbox swaps the worker's collect folder for a link to the worker's own files: refused, nothing read.
    const secrets = await realpath(await mkdtemp(path.join(tmpdir(), 'cc-sync-outside-')));
    temps.push(secrets);
    await rm(path.join(folder, FIXTURE_FOLDER, 'collect'), { recursive: true, force: true });
    await symlink(secrets, path.join(folder, FIXTURE_FOLDER, 'collect'));
    await writeFile(path.join(folder, 'more.md'), 'more\n');
    git(folder, 'add', '-A');
    git(folder, 'commit', '-qm', 'docs: more');
    await expect(
      sync.collect(actor, host.lease.id, { git: repo.service, branch: LANE, base: collected.head }),
    ).rejects.toThrow(/not a folder/);
    expect(await readdir(secrets)).toEqual([]);
    expect(git(repo.dir, 'rev-parse', LANE)).toBe(collected.head);

    // The project's sandbox on the hub does the same with the hub's transfer folder: refused, nothing written there.
    const other = await hubRepo();
    await symlink(secrets, path.join(other.dir, '.git', 'cuck-transfers'));
    const second = await lease('boxed2@example.com');
    await expect(sync.sync(second.actor, second.host.lease.id, { git: other.service, branch: LANE })).rejects.toThrow(
      /not a folder/,
    );
    expect(await readdir(secrets)).toEqual([]);
    await rm(secrets, { recursive: true, force: true });
  });
});
