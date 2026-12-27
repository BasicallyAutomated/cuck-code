/**
 * verify-nested-game-devices: the devices wave end to end on the first real project's SHAPE (NestedGame, measured
 * 2026-11-21; a FIXTURE only, packages/cli/test/fixtures/nested-game.ts, never the real folders or a real Claude Code home).
 * One chain, each link a different lane's code, all real: the CLI's transfer export, the engine's import and transfer
 * routes, the hub's working trees, a paired worker in process (its real WorkerSide and the CLI's DeviceTrees, real git
 * on both ends), the local-input store and linker, and the session's `list_worktrees` / `wipe_worktree` tools under the
 * runtime's gate.
 *
 *  1. A nested repo with a space in its path, its history, 3 uncommitted changes and a gitignored `RawAssets/` is
 *     transferred from a fixture Claude Code home that only has the PARENT's folder (D12–D14). The canonical repository
 *     under the temp PROJECTS_ROOT has every commit, `main` at the real HEAD and `claude-transfer/uncommitted`.
 *  2. The project declares `RawAssets` as a local input (D7). A hub tree lands under the temp WORKTREES_ROOT (D2) and
 *     reports `RawAssets` missing: the hub has no source set, which is never fatal.
 *  3. A device tree of `claude-transfer/uncommitted` is made on the paired worker (D3/D4): the uncommitted work is
 *     there, `RawAssets` is linked from the device's source folder, and the tree is still clean.
 *  4. `list_worktrees` (the session tool, through the real port) shows both trees with their device (D8).
 *  5. The worker disconnects; `wipe_worktree`, approved by the person, is QUEUED; the worker reconnects and the folder
 *     is gone, the row says wiped (D6). The device's source `RawAssets` is untouched (the link went, never its target).
 *  6. The canonical repository is untouched: the same HEAD, `main`, tag and uncommitted branch, a clean working tree;
 *     the only new branch is the hub tree's own.
 *
 * Negative controls: ./verify-nested-game-devices-mutants.sh breaks one link at a time and each must make this file fail:
 * the offline wipe skips the durable queue (step 5), and the device's tree.create stops linking the local inputs
 * (step 3).
 */
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { lstat, mkdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  CLAUDE_TRANSFER_DEFAULT_BOUNDS,
  CLAUDE_TRANSFER_UNCOMMITTED_BRANCH,
  type ClaudeTransfer,
  type CodeImportJob,
  type WorkingTree,
  type WorktreeInputs,
} from '../../../src/api/contract/index.ts';
import { CODE_PROFILE, createRuntime } from '../../../packages/agent-runtime/src/index.ts';
import { done, fakePorts, scriptedModel } from '../../../packages/agent-runtime/src/testing/index.ts';
import { attachHostExtension } from '../../../packages/agent-runtime/src/tools/agents/extension.ts';
import { WORKTREES } from '../../../packages/agent-runtime/src/tools/worktrees/index.ts';
import { envName } from '../../../packages/cli/src/brand.ts';
import { exportClaudeTransfer } from '../../../packages/cli/src/transfer/export.ts';
import { zipFolder } from '../../../packages/cli/src/transfer/project.ts';
import { connectUrl, dial } from '../../../packages/cli/src/worker/connection.ts';
import { hostFactory } from '../../../packages/cli/src/worker/command.ts';
import { newIdentity, type Identity } from '../../../packages/cli/src/worker/identity.ts';
import { selfReport } from '../../../packages/cli/src/worker/report.ts';
import { TREE_INPUTS_FILE } from '../../../packages/cli/src/worker/tree-inputs.ts';
import { deviceTrees, type DeviceTrees } from '../../../packages/cli/src/worker/trees.ts';
import { makeNestedGame, type NestedGameFixture } from '../../../packages/cli/test/fixtures/nested-game.ts';
import { TREE_BASE_FRAMES, TREE_TRANSFER_FRAMES } from '../../../packages/tool-host/src/protocol/worker-trees.ts';
import { memoryJournal, WorkerSide } from '../../../packages/tool-host/src/wire/worker.ts';
import type { WorkerSocket } from '../../../packages/tool-host/src/wire/worker-mux.ts';
import type { TreeOrder } from '../../../packages/tool-host/src/wire/worker-trees.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { localPrincipal } from '../auth/local.ts';
import { folderOfProject } from '../project-folders/folder.ts';
import { enableForOwner, REMOTE, until } from './fixture.ts';
import { machinesOf, treesOf } from './module.ts';
import { createPairingCode } from './pairing.ts';
import type { MachinesTables } from './repo.ts';
import { worktreesToolPortOf } from './worktrees-tool-port.ts';

const CHUNK = 1024 * 1024;
const NOW = new Date('2026-11-21T12:00:00Z');
const IDENTITY = {
  GIT_AUTHOR_NAME: 'Hub',
  GIT_AUTHOR_EMAIL: 'hub@example.com',
  GIT_COMMITTER_NAME: 'Hub',
  GIT_COMMITTER_EMAIL: 'hub@example.com',
};
const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', args, { cwd, encoding: 'utf8', env: { ...process.env, ...IDENTITY } }).trim();
/** The canonical repository's refs and state, compared before and after the trees came and went. */
const stateOf = (repo: string) => ({
  head: git(repo, 'rev-parse', 'HEAD'),
  symbolic: git(repo, 'symbolic-ref', '--short', 'HEAD'),
  refs: git(repo, 'for-each-ref', '--format=%(refname) %(objectname)', 'refs/heads', 'refs/tags')
    .split('\n')
    .filter(Boolean),
  status: git(repo, 'status', '--porcelain', '--untracked-files=no'),
});

const suite = process.platform === 'win32' ? describe.skip : describe;

suite('verify-nested-game-devices: transfer → canonical repo → hub and device trees → AI tools → queued wipe', () => {
  let f: NestedGameFixture;
  let t: TestServer;
  let hub = '';
  let projectId = '';
  let repo = '';
  let worktreesRoot = '';
  let treesRoot = '';
  let deviceSource = '';
  let machineId = '';
  let identity: Identity;
  let side: WorkerSide;
  let device: DeviceTrees;
  let socket: WorkerSocket | null = null;
  let before: ReturnType<typeof stateOf>;
  let hubTree: WorkingTree;
  let deviceTree: WorkingTree;
  const configKey = envName('CONFIG_DIR');
  const configBefore = process.env[configKey];

  const report = () => ({
    ...selfReport({ tools: ['fs.read'], frames: [...TREE_BASE_FRAMES, ...TREE_TRANSFER_FRAMES] }),
    fingerprint: REMOTE,
  });
  const request = (method: string, url: string, body?: unknown) =>
    t.request(method, url, { token: t.local.accessToken, ...(body === undefined ? {} : { body }) });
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
        token: t.local.accessToken,
        body: bytes.subarray(offset, offset + CHUNK),
      });
      expect(chunk.statusCode, chunk.body).toBe(204);
    }
    expect((await request('POST', `/v1/uploads/${uploadId}/complete`)).statusCode).toBe(200);
    return uploadId;
  }
  const trees = () => `/v1/code/projects/${projectId}/worktrees`;
  const getTree = (treeId: string) => call<WorkingTree>('GET', `${trees()}/${treeId}`);

  async function connect(): Promise<void> {
    const dialled = await dial({ url: connectUrl(hub), identity, report: report() });
    socket = dialled.socket;
    side.attach(dialled.socket);
    await until(() => machinesOf(t.built.services)?.isConnected(machineId) === true, 'the device to connect');
  }
  async function disconnect(): Promise<void> {
    socket?.close();
    socket = null;
    await until(() => machinesOf(t.built.services)?.isConnected(machineId) !== true, 'the device to drop');
  }

  /** One session turn calling `calls`, the person answering `allow_once` to anything asked (the approval gate). */
  async function aiTurn(calls: readonly { name: string; input: unknown }[]) {
    const principal = await localPrincipal(t.built.services.db, t.now());
    const port = worktreesToolPortOf(t.built.services, principal);
    if (port === undefined) throw new Error('the machines module did not provide the trees’ operations');
    const model = scriptedModel([
      [...calls.map((one, i) => ({ type: 'tool_use' as const, id: `c${String(i)}`, ...one })), done('tool_use')],
      [done('end_turn')],
    ]);
    const runtime = createRuntime(
      attachHostExtension(fakePorts({ model }), WORKTREES, port),
      { ...CODE_PROFILE, toolFolders: ['worktrees'], maxStepsPerTurn: 4 },
      { jsonSchemaOf: () => ({ type: 'object' }) },
    );
    const session = await runtime.createSession({
      projectId,
      title: 'trees',
      mode: 'ask',
      ceiling: { max: 'bypass', reason: 'keys' },
    });
    const asked: string[] = [];
    const result = await runtime.runTurn(
      session.id,
      'Show the trees, then wipe the one on the laptop.',
      {
        emit: () => undefined,
        askPerson: (ask) => {
          asked.push(ask.tool);
          return Promise.resolve('allow_once');
        },
      },
      new AbortController().signal,
    );
    const outcomes = result.steps.flatMap((step) =>
      step.kind === 'tool' ? [{ name: step.call.name, outcome: step.outcome }] : [],
    );
    return { asked, outcomes };
  }

  beforeAll(async () => {
    Object.assign(process.env, IDENTITY);
    f = await makeNestedGame();
    // The hub's own per-device folder (its local-input sources) is a temp one, never the engine account's.
    process.env[configKey] = path.join(f.base, 'hub-config');
    worktreesRoot = path.join(f.base, 'worktrees-root');
    await mkdir(worktreesRoot);
    t = await testServer({
      PROJECTS_ROOT: path.join(f.base, 'projects-root'),
      WORKTREES_ROOT: worktreesRoot,
      UPLOAD_CHUNK_BYTES: String(CHUNK),
      UPLOAD_MAX_BYTES: String(64 * 1024 * 1024),
    });
    await t.built.app.listen({ port: 0, host: '127.0.0.1' });
    hub = `http://127.0.0.1:${String((t.built.app.server.address() as AddressInfo).port)}`;

    // 1. The transfer: the parent's Claude Code folder only, its picked items, the repo with history and uncommitted.
    const bundle = await exportClaudeTransfer({
      projectPath: f.nested,
      claudeHome: f.claudeHome,
      claudeDirShown: '<fixture>',
      bounds: CLAUDE_TRANSFER_DEFAULT_BOUNDS,
      userInstructions: false,
      home: f.home,
      exporter: 'test',
      now: () => NOW,
      parent: 'all',
    });
    const zip = (await zipFolder(f.nested, bundle.git?.bundle ?? null)).zip;
    const job = await call<CodeImportJob>('POST', '/v1/code/imports', {
      projects: [
        {
          name: 'Nested Game',
          source: { kind: 'zip', uploadId: await upload(zip, 'nested-game.zip') },
          analysis: false,
        },
      ],
    });
    await t.runJobs();
    const imported = await call<CodeImportJob>('GET', `/v1/code/imports/${job.id}`);
    expect(imported.status, JSON.stringify(imported.items)).toBe('done');
    projectId = imported.items[0]?.projectId ?? '';
    repo = (await folderOfProject(t.built.services, projectId)) ?? '';
    const transfer = await call<ClaudeTransfer>('POST', `/v1/code/projects/${projectId}/claude-transfers`, {
      uploadId: await upload(bundle.zip, 'claude-transfer.zip'),
    });
    expect(transfer.status, JSON.stringify(transfer.warnings)).toBe('done');

    // A paired device whose trees folder is its own; its local-input source is the person's original checkout.
    const db = t.built.services.db.$extendTables<MachinesTables>();
    const { code } = await createPairingCode(db, t.local.userId, t.now());
    const fresh = await newIdentity(hub);
    const paired = await dial({ url: connectUrl(hub), identity: fresh, report: report(), pairingCode: code });
    paired.socket.close();
    machineId = paired.machineId;
    identity = { stored: { ...fresh.stored, machineId }, sign: (payload) => fresh.sign(payload) };
    const machines = machinesOf(t.built.services);
    if (machines === undefined) throw new Error('the machines module is not ready');
    await enableForOwner(machines, machineId, { userId: t.local.userId, serverAdmin: false });
    const deviceHome = await realpath(f.base);
    treesRoot = path.join(deviceHome, 'laptop', 'trees');
    const workerDir = path.join(deviceHome, 'laptop', 'worker');
    await mkdir(workerDir, { recursive: true });
    deviceSource = f.nested;
    await writeFile(
      path.join(workerDir, TREE_INPUTS_FILE),
      JSON.stringify({ version: 1, projects: { [projectId]: { root: deviceSource, paths: {} } } }),
    );
    await mkdir(treesRoot, { recursive: true });
    device = await deviceTrees({ treesRoot, hubUrl: hub, env: process.env, retryMs: 10, workerDir });
    side = await WorkerSide.start({
      journal: memoryJournal(),
      createHost: hostFactory([path.join(deviceHome, 'laptop')], false, process.env),
      trees: {
        inventory: () => device.inventory(),
        run: (order: TreeOrder) => device.run(order),
      },
    });
    await connect();
  }, 240_000);

  afterAll(async () => {
    await side.close();
    await t.close();
    if (configBefore === undefined) Reflect.deleteProperty(process.env, configKey);
    else process.env[configKey] = configBefore;
    await rm(f.base, { recursive: true, force: true });
  });

  it('1. the transfer lands the history and the uncommitted work in the canonical repository under PROJECTS_ROOT', () => {
    expect(repo.startsWith(path.join(f.base, 'projects-root'))).toBe(true);
    expect(git(repo, 'symbolic-ref', '--short', 'HEAD')).toBe('main');
    expect(git(repo, 'rev-parse', 'main')).toBe(f.commits.at(-1));
    expect(git(repo, 'rev-list', '--count', 'main')).toBe(String(f.commits.length));
    expect(git(repo, 'rev-parse', `${CLAUDE_TRANSFER_UNCOMMITTED_BRANCH}^`)).toBe(f.commits.at(-1));
    expect(existsSync(path.join(repo, 'RawAssets'))).toBe(false);
    before = stateOf(repo);
    expect(before.status).toBe('');
  });

  it('2. a declared local input; a hub tree under WORKTREES_ROOT reports it missing (no source on the hub)', async () => {
    const inputs = await call<WorktreeInputs>('PATCH', `/v1/code/projects/${projectId}/worktree-inputs`, {
      paths: ['RawAssets'],
    });
    expect(inputs.paths).toEqual(['RawAssets']);
    hubTree = await call<WorkingTree>('POST', trees(), { machineId: null, branch: 'feat/arena' });
    expect(hubTree).toMatchObject({ location: 'hub', machineId: null, status: 'active' });
    expect(hubTree.path).toBe(path.join(worktreesRoot, projectId, 'feat_arena'));
    expect(hubTree.inputs).toEqual({ linked: [], missing: ['RawAssets'] });
    expect(git(hubTree.path, 'rev-parse', 'HEAD')).toBe(before.head);
  }, 60_000);

  it('3. a device tree of the uncommitted branch: the work is there, RawAssets linked from the source, still clean', async () => {
    deviceTree = await call<WorkingTree>('POST', trees(), {
      machineId,
      branch: CLAUDE_TRANSFER_UNCOMMITTED_BRANCH,
    });
    const folder = path.join(treesRoot, projectId, 'claude-transfer_uncommitted');
    expect(deviceTree).toMatchObject({ location: 'device', machineId, path: folder, status: 'active' });
    expect(await readFile(path.join(folder, 'games', 'dir with space', 'level 1.txt'), 'utf8')).toBe(
      'level one, remade\n',
    );
    const link = await lstat(path.join(folder, 'RawAssets'));
    expect(link.isSymbolicLink()).toBe(true);
    expect(await readFile(path.join(folder, 'RawAssets', 'disc1.bin'), 'utf8')).toBe('ORIGINAL-DISC-BYTES\n');
    expect(git(folder, 'status', '--porcelain')).toBe('');
    side.treesChanged();
    await until(
      async () => {
        await treesOf(t.built.services)?.settled(machineId);
        const tree = await getTree(deviceTree.id);
        return tree.dirtyFiles === 0 && tree.inputs?.missing.length === 0;
      },
      'the device to report its tree',
      15_000,
    );
    expect((await getTree(deviceTree.id)).inputs).toEqual({ linked: ['RawAssets'], missing: [] });
  }, 90_000);

  it('4. list_worktrees (the session tool) shows both trees with their device', async () => {
    const { asked, outcomes } = await aiTurn([{ name: 'list_worktrees', input: {} }]);
    expect(asked).toEqual([]);
    const text = JSON.stringify(outcomes);
    const listed = outcomes[0];
    expect(listed?.name).toBe('list_worktrees');
    expect(text).toContain(hubTree.id);
    expect(text).toContain(deviceTree.id);
    const machine = (await call<{ name: string }>('GET', `/v1/machines/${machineId}/worktrees`)).name;
    expect(text).toContain(`"device":${JSON.stringify(machine)}`);
    expect(text).toContain(`"device":${JSON.stringify(hubTree.deviceName)}`);
    expect(text).toContain('"missingInputs":["RawAssets"]');
    expect(text).toContain(`"canonical":{"path":${JSON.stringify(repo)}`);
  }, 60_000);

  it('5. offline: wipe_worktree (approved) is queued; on reconnect the folder goes, the row says wiped', async () => {
    await disconnect();
    const { asked, outcomes } = await aiTurn([{ name: 'wipe_worktree', input: { treeId: deviceTree.id } }]);
    expect(asked).toEqual(['wipe_worktree']);
    expect(JSON.stringify(outcomes)).toContain('"outcome":"queued"');
    expect((await getTree(deviceTree.id)).status).toBe('wipe_queued');

    await connect();
    await until(
      async () => {
        await treesOf(t.built.services)?.settled(machineId);
        return (await getTree(deviceTree.id)).status === 'wiped';
      },
      'the queued wipe to run',
      15_000,
    );
    expect(existsSync(deviceTree.path)).toBe(false);
    // The link went, never what it pointed at: the person's originals are where they were.
    expect(await readFile(path.join(deviceSource, 'RawAssets', 'disc1.bin'), 'utf8')).toBe('ORIGINAL-DISC-BYTES\n');
  }, 90_000);

  it('6. the canonical repository is untouched: same HEAD and refs (plus the hub tree’s own branch), clean', () => {
    const after = stateOf(repo);
    expect(after.head).toBe(before.head);
    expect(after.symbolic).toBe('main');
    expect(after.status).toBe('');
    const added = after.refs.filter((ref) => !before.refs.includes(ref));
    expect(before.refs.every((ref) => after.refs.includes(ref))).toBe(true);
    expect(added).toEqual([`refs/heads/feat/arena ${before.head}`]);
  });
});
