/**
 * verify-rust-worker (2026-11-21: every AutoHUB agent a built-in Cuck Code worker): the REAL Rust tool host's
 * worker (the `tool-host` binary, the same crate the AutoHUB agent embeds) against the real local-mode server, end to
 * end. The binary runs as a child process on the pipe wire (`--worker-stdio --worker-trees`): sessions, trees, local
 * inputs, the deny list and every byte check are its own. What this repository cannot put in the binary is what the
 * AutoHUB agent supplies in Rust and `cuck worker run --rust-host` supplies in Node: the WebSocket, the device-key
 * handshake and the pinned HTTPS. Here that is `packages/cli/src/worker/connection.ts` (`dial`, real key, real pin
 * through the worker gateway) and `pinnedFetch`, relaying frames and transfers for the child.
 *
 *  - A fake linked hub mints a code (`workers.pairingCode`); the worker pairs with it through the gateway and is
 *    accepted at once, with no Accept: the Sandbox ceiling, named after the hostname the hub gave, `pairedVia: 'hub'`.
 *  - It announces what the binary says it serves (`I` line): the 1.5 tree frames, and `sandboxes` as the binary
 *    decides from what this machine has (detected, not placed: a Sandbox lease is refused, never run directly).
 *  - The server creates a device tree on it; the declared local input is linked from the source the SERVER set for
 *    that device; the tree is listed with the device's name; a save-wipe pushes the edit to a wip branch and deletes
 *    the folder on the device.
 *  - A forbidden source injected into a `tree.create` past the server's checks (the relay rewrites the order) is
 *    refused by the Rust worker itself: the tree is made, the input is missing, nothing of the source reaches it.
 *  - The fleet-wide stop refuses a new lease on it (`unavailable`) until resumed.
 *
 * Needs `TOOL_HOST_RUST_BIN` (built with `cargo build -p app-tool-host --bin tool-host`), like the conformance suite.
 * Negative controls: ./verify-rust-worker-mutants.sh (the Rust deny list allows everything; the server sends no source).
 */
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { execFileSync } from 'node:child_process';
import { existsSync, lstatSync, readlinkSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type {
  CodeProject,
  DeviceInputSources,
  ProjectWorktrees,
  WipeWorkingTreesAnswer,
  WorkingTree,
} from '../../../src/api/contract/index.ts';
import { connectUrl, dial } from '../../../packages/cli/src/worker/connection.ts';
import { newIdentity, type Identity } from '../../../packages/cli/src/worker/identity.ts';
import { normalizePin, pinnedFetch } from '../../../packages/cli/src/worker/pin.ts';
import { selfReport } from '../../../packages/cli/src/worker/report.ts';
import { parseHubWorkerPairingCode, type AppLinkUpItem } from '../../../packages/sdk/src/hub/app-link/index.ts';
import type { WorkerFrame15Type } from '../../../packages/tool-host/src/protocol/worker-trees.ts';
import type { WorkerSocket } from '../../../packages/tool-host/src/wire/worker-mux.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { relayFor } from '../app-link/events.ts';
import { answerRequest } from '../app-link/ops/index.ts';
import { LOCAL_USER_ID, localPrincipal } from '../auth/local.ts';
import { openForCode } from '../code/workspace.ts';
import { until } from './fixture.ts';
import { hubMachineId } from './hub-agents.ts';
import { machinesOf, workerGatewayOf } from './module.ts';
import { getMachine, type MachinesTables } from './repo.ts';
import type { MachinesService } from './service.ts';

const binary = process.env['TOOL_HOST_RUST_BIN'];
const IDENTITY = {
  GIT_AUTHOR_NAME: 'Hub',
  GIT_AUTHOR_EMAIL: 'hub@example.com',
  GIT_COMMITTER_NAME: 'Hub',
  GIT_COMMITTER_EMAIL: 'hub@example.com',
};
const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', args, { cwd, encoding: 'utf8', env: { ...process.env, ...IDENTITY } }).trim();
const FINGERPRINT = 'd'.repeat(64);

/** What the binary says first: the frames it serves, whether it places sandboxes, what it detected. */
interface RustInfo {
  readonly frames: WorkerFrame15Type[];
  readonly sandboxes: boolean;
  readonly detected: { readonly bubblewrap: boolean; readonly docker: boolean };
}

/** The child's relay: socket frames both ways (`A`/`X`/`T`/`B`) and its transfers over the pinned HTTPS (`H`/`h`). */
class RustWorker {
  readonly #child: ChildProcessWithoutNullStreams;
  #socket: WorkerSocket | null = null;
  #sending: Promise<void> = Promise.resolve();
  readonly info: Promise<RustInfo>;
  /** Rewrites each order on its way to the child (a server that forgot its checks); identity by default. */
  inject: (frame: string) => string = (frame) => frame;
  readonly stderr: string[] = [];

  readonly #transfers: { readonly hubUrl: string; readonly fetch: typeof fetch };

  constructor(args: readonly string[], transfers: { readonly hubUrl: string; readonly fetch: typeof fetch }) {
    this.#transfers = transfers;
    this.#child = spawn(binary ?? 'tool-host', ['--worker-stdio', ...args], { stdio: ['pipe', 'pipe', 'pipe'] });
    createInterface({ input: this.#child.stderr }).on('line', (line) => this.stderr.push(line));
    let gotInfo: (info: RustInfo) => void = () => undefined;
    this.info = new Promise((resolve) => (gotInfo = resolve));
    createInterface({ input: this.#child.stdout }).on('line', (line) => {
      const tag = line.slice(0, 1);
      const body = line.slice(1);
      if (tag === 'I') gotInfo(JSON.parse(body) as RustInfo);
      else if (tag === 'H') void this.#transfer(body);
      else if ((tag === 'T' || tag === 'B') && this.#socket !== null) {
        const socket = this.#socket;
        this.#sending = this.#sending
          .then(() =>
            tag === 'T' ? socket.sendText(body) : socket.sendBinary(new Uint8Array(Buffer.from(body, 'base64'))),
          )
          .catch(() => undefined);
      }
    });
  }

  #write(line: string): void {
    if (this.#child.stdin.writable) this.#child.stdin.write(`${line}\n`);
  }

  async #transfer(body: string): Promise<void> {
    const order = JSON.parse(body) as {
      id: number;
      op: string;
      path: string;
      token: string;
      size: number;
      file: string;
    };
    const url = `${this.#transfers.hubUrl}${order.path}`;
    const auth = { authorization: `Bearer ${order.token}` };
    let error: string | null = null;
    try {
      if (order.op === 'download') {
        const response = await this.#transfers.fetch(url, { headers: auth });
        if (!response.ok) throw new Error(`download ${String(response.status)}`);
        await writeFile(order.file, Buffer.from(await response.arrayBuffer()));
      } else {
        const bytes = await readFile(order.file);
        const response = await this.#transfers.fetch(`${url}?offset=0`, {
          method: 'PUT',
          headers: { ...auth, 'content-type': 'application/octet-stream' },
          body: bytes,
        });
        if (!response.ok) throw new Error(`upload ${String(response.status)}`);
      }
    } catch (failure) {
      error = failure instanceof Error ? failure.message : String(failure);
    }
    this.#write(`h${JSON.stringify({ id: order.id, error })}`);
  }

  attach(socket: WorkerSocket): void {
    this.#socket = socket;
    this.#write('A');
    socket.onText((frame) => {
      if (this.#socket === socket && !frame.includes('\n')) this.#write(`T${this.inject(frame)}`);
    });
    socket.onBinary((bytes) => {
      if (this.#socket === socket) this.#write(`B${Buffer.from(bytes).toString('base64')}`);
    });
    socket.onClose(() => {
      if (this.#socket !== socket) return;
      this.#socket = null;
      this.#write('X');
    });
  }

  async close(): Promise<void> {
    this.#socket = null;
    this.#child.stdin.end();
    const exited = new Promise((resolve) => this.#child.once('exit', resolve));
    const timer = setTimeout(() => this.#child.kill(), 5_000);
    await exited;
    clearTimeout(timer);
  }
}

const suite = process.platform === 'win32' || binary === undefined ? describe.skip : describe;

suite('verify-rust-worker: the real Rust worker paired through the linked hub, trees, inputs, the stop', () => {
  let t: TestServer;
  let machines: MachinesService;
  let projectId: string;
  let repo: string;
  let treesRoot: string;
  let ownData: string;
  let sources: string;
  let worker: RustWorker;
  let info: RustInfo;
  const temps: string[] = [];
  const machineId = hubMachineId('agent-rust');
  const db = () => t.built.services.db.$extendTables<MachinesTables>();
  const actor = { userId: LOCAL_USER_ID, serverAdmin: false };
  const gatewayUrl = (): string => workerGatewayOf(t.built.services)?.status().url ?? 'no-gateway';
  const trees = (): string => `/v1/code/projects/${projectId}/worktrees`;
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- the caller names the contract's type
  const call = async <T>(method: string, url: string, body?: unknown): Promise<{ status: number; json: T }> => {
    const response = await t.request(method, url, {
      token: t.local.accessToken,
      ...(body === undefined ? {} : { body }),
    });
    return { status: response.statusCode, json: response.json<T>() };
  };
  let request = 0;
  async function ask(body: Readonly<Record<string, unknown>>): Promise<AppLinkUpItem & { type: 'reply' }> {
    request += 1;
    const reply = await answerRequest(t.built.services, relayFor(t.built.services), {
      type: 'request',
      requestId: `r${String(request)}`,
      actor: { subject: 'hub-admin', displayName: 'Hub admin' },
      request: body as never,
    });
    if (reply.type !== 'reply') throw new Error('no reply');
    return reply;
  }
  const report = () => ({
    ...selfReport({ tools: ['fs.read'], frames: info.frames, sandboxes: info.sandboxes }),
    name: 'what-the-worker-calls-itself',
    fingerprint: FINGERPRINT,
  });

  beforeAll(async () => {
    Object.assign(process.env, IDENTITY);
    const base = await realpath(await mkdtemp(path.join(tmpdir(), 'cc-rust-worker-')));
    temps.push(base);
    const projects = path.join(base, 'projects');
    const work = path.join(base, 'agent-data', 'code-worker', 'work');
    treesRoot = path.join(work, 'trees');
    ownData = path.join(base, 'agent-data');
    sources = path.join(base, 'discs');
    for (const dir of [projects, work, path.join(sources, 'RawAssets'), path.join(ownData, 'RawAssets')])
      await mkdir(dir, { recursive: true });
    await writeFile(path.join(sources, 'RawAssets', 'disc1.iso'), 'disc one\n');
    await writeFile(path.join(ownData, 'RawAssets', 'key.pem'), 'the agent’s own data\n');
    t = await testServer({ WORKER_GATEWAY_BIND: '127.0.0.1', WORKER_GATEWAY_PORT: '0', PROJECTS_ROOT: projects });
    await t.built.app.listen({ port: 0, host: '127.0.0.1' });
    const service = machinesOf(t.built.services);
    if (service === undefined) throw new Error('the machines module is not ready');
    machines = service;
    await until(() => gatewayUrl().startsWith('https://127.0.0.1:'), 'the worker gateway to serve');
    const created = await call<CodeProject>('POST', '/v1/code/projects', {
      name: 'NestedGame',
      source: { kind: 'empty' },
    });
    projectId = created.json.id;
    const principal = await localPrincipal(t.built.services.db, t.now());
    repo = (await openForCode(t.built.services.db, t.built.services, principal, projectId, 'read')).dir;
    git(repo, 'init', '-q', '-b', 'main');
    await writeFile(path.join(repo, 'README.md'), '# NestedGame\n');
    git(repo, 'add', '-A');
    git(repo, 'commit', '-qm', 'chore: start');
    expect(
      (await call('PATCH', `/v1/code/projects/${projectId}/worktree-inputs`, { paths: ['RawAssets'] })).status,
    ).toBe(200);
  }, 60_000);
  afterAll(async () => {
    await worker.close();
    await t.close();
    for (const dir of temps) await rm(dir, { recursive: true, force: true });
  });

  it('pairs through the hub with no Accept, at the lowest level, and announces what the binary serves', async () => {
    const reply = await ask({
      op: 'workers.pairingCode',
      autohubDeviceId: 'agent-rust',
      hostname: 'studio-pc',
      os: 'linux',
    });
    if (!reply.ok) throw new Error(`refused: ${reply.error.code}`);
    const minted = parseHubWorkerPairingCode(reply.result);
    if (minted === null) throw new Error('a malformed pairing code answer');
    const pin = normalizePin(minted.fingerprint) ?? 'no-pin';
    worker = new RustWorker(
      ['--worker-root', path.dirname(treesRoot), '--worker-trees', treesRoot, '--worker-own-data', ownData],
      { hubUrl: minted.serverUrl, fetch: pinnedFetch(pin) },
    );
    info = await worker.info;
    // The tree frames, create/sync/push included (the binary has a transport); sandboxes as the binary decides.
    expect(info.frames).toEqual(expect.arrayContaining(['tree.inventory', 'tree.create', 'tree.push', 'tree.wipe']));
    console.info(
      `rust worker: detected bubblewrap=${String(info.detected.bubblewrap)} docker=${String(info.detected.docker)}, announces sandboxes=${String(info.sandboxes)}`,
    );

    const fresh = await newIdentity(minted.serverUrl);
    const paired = await dial({
      url: connectUrl(minted.serverUrl),
      identity: fresh,
      report: report(),
      pairingCode: minted.code,
      pin,
    });
    paired.socket.close();
    expect(paired.machineId).toBe(machineId);
    const identity: Identity = { stored: { ...fresh.stored, machineId, pin }, sign: (payload) => fresh.sign(payload) };
    const { socket } = await dial({ url: connectUrl(gatewayUrl()), identity, report: report(), pin });
    worker.attach(socket);
    await until(() => machines.isConnected(machineId), 'the Rust worker to connect');
    expect(await getMachine(db(), machineId)).toMatchObject({
      name: 'studio-pc',
      ceiling: 'sandbox',
      workerEnabled: true,
      pairedVia: 'hub',
      autohubDeviceId: 'agent-rust',
      sandboxes: info.sandboxes,
    });
    if (!info.sandboxes)
      await expect(
        machines.startLease(actor, {
          machineId,
          level: 'sandbox',
          purpose: 'sandboxed',
          root: treesRoot,
          mode: 'acceptEdits',
        }),
      ).rejects.toMatchObject({ name: 'MachineRefusal', code: 'unsupported' });
  }, 60_000);

  let treeId = '';
  it('makes a device tree with the input the server set, lists it by the device’s name, and save-wipes it', async () => {
    const set = await call<DeviceInputSources>('PUT', `/v1/machines/${machineId}/worktree-input-sources/${projectId}`, {
      root: sources,
      paths: {},
    });
    expect(set.status, JSON.stringify(set.json)).toBe(200);
    const made = await call<WorkingTree>('POST', trees(), { machineId, branch: 'feat/discs' });
    expect(made.status, JSON.stringify(made.json)).toBe(200);
    treeId = made.json.id;
    const folder = path.join(treesRoot, projectId, 'feat_discs');
    expect(made.json).toMatchObject({
      location: 'device',
      machineId,
      deviceName: 'studio-pc',
      path: folder,
      status: 'active',
    });
    expect(made.json.inputs).toEqual({ linked: ['RawAssets'], missing: [] });
    expect(git(folder, 'config', '--local', 'cuck.tree')).toBe(treeId);
    expect(lstatSync(path.join(folder, 'RawAssets')).isSymbolicLink()).toBe(true);
    expect(readlinkSync(path.join(folder, 'RawAssets'))).toBe(path.join(sources, 'RawAssets'));

    const listed = await call<ProjectWorktrees>('GET', trees());
    expect(listed.json.trees.find((tree) => tree.id === treeId)).toMatchObject({
      deviceName: 'studio-pc',
      deviceOnline: true,
    });

    await writeFile(path.join(folder, 'notes.md'), 'arena notes from the device\n');
    const wiped = await call<WipeWorkingTreesAnswer>('POST', `${trees()}/${treeId}/wipe`, { mode: 'save' });
    const result = wiped.json.results[0];
    expect(result, JSON.stringify(wiped.json)).toMatchObject({ outcome: 'wiped' });
    expect(result?.savedTo ?? '').toMatch(/^wip\/.+\/feat\/discs$/);
    expect(git(repo, 'show', `${result?.savedTo ?? ''}:notes.md`)).toBe('arena notes from the device');
    expect(existsSync(folder)).toBe(false);
    // The input's source is untouched by the wipe (a link was removed, never what it pointed at).
    expect(existsSync(path.join(sources, 'RawAssets', 'disc1.iso'))).toBe(true);
  }, 90_000);

  it('refuses a forbidden source injected past the server: the Rust worker’s own deny list', async () => {
    const forbidden = path.join(ownData, 'RawAssets');
    worker.inject = (frame) => {
      const parsed = JSON.parse(frame) as { type?: string; source?: unknown };
      if (parsed.type !== 'tree.create') return frame;
      return JSON.stringify({ ...parsed, source: { root: null, paths: { RawAssets: forbidden } } });
    };
    const made = await call<WorkingTree>('POST', trees(), { machineId, branch: 'feat/forged' });
    worker.inject = (frame) => frame;
    expect(made.status, JSON.stringify(made.json)).toBe(200);
    expect(made.json.inputs).toEqual({ linked: [], missing: ['RawAssets'] });
    expect(existsSync(path.join(treesRoot, projectId, 'feat_forged', 'RawAssets'))).toBe(false);
  }, 60_000);

  it('the fleet-wide stop refuses a new lease on it until resumed', async () => {
    await machines.setCeiling(machineId, actor, 'direct');
    expect(await ask({ op: 'workers.stop' })).toMatchObject({ ok: true, result: { stopped: true } });
    await expect(
      machines.startLease(actor, {
        machineId,
        level: 'direct',
        purpose: 'during the stop',
        root: treesRoot,
        mode: 'acceptEdits',
      }),
    ).rejects.toMatchObject({ name: 'MachineRefusal', code: 'unavailable' });
    expect(await ask({ op: 'workers.resume' })).toMatchObject({ ok: true, result: { stopped: false } });
  });
});
