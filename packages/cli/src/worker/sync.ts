/**
 * Sync and collect on the worker (A3.5; DESIGN § Git as a service › Where the repository lives): a session's folder
 * becomes a clone of a branch fetched from the hub, and its new commits go back as the explicit collect. Git never
 * travels over the worker socket: the hub hands the session a bundle path and a one-transfer token
 * (protocol 1.2 `transfer`), and the bytes move over the hub's HTTPS — one resumable download, or 8 MiB parts up.
 *
 * Where the git runs is where the session's commands run: as the login user for a Direct session, in the session's
 * container for a Sandbox one (./sandbox.ts `sandboxGit`). This process only moves bytes, through files it opens
 * without following a symlink a sandbox may have planted (packages/tool-host/src/node/transfer-file.ts).
 *
 *  - clone: only into a folder that holds no repository yet (init, fetch the branch from the bundle, check it out),
 *    and only at the commit the hub named.
 *  - collect: `base..branch` as a bundle (nothing past `base` → nothing uploaded); whether the branch moves on the
 *    hub is the hub's git service's decision (server/features/git/collect.ts), not this side's.
 */
import { spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { lstat, realpath, unlink } from 'node:fs/promises';
import path from 'node:path';
import type { GitRun } from '../../../tool-host/src/node/git.ts';
import { confinedDir, openConfined } from '../../../tool-host/src/node/transfer-file.ts';
import { EnvPolicy } from '../../../tool-host/src/policy/env.ts';
import type { SessionOpenMessage, TransferMessage, TransferResult } from '../../../tool-host/src/protocol/worker.ts';
import type { XferIncoming, XferRoad } from '../../../tool-host/src/wire/worker-xfer.ts';
import type { WorkerSandboxes } from '../../../../runner/src/worker-mode/index.ts';
import { say } from '../copy.ts';
import { sandboxGit } from './sandbox.ts';

/** The hub's transfer endpoint: the only path an order may name. */
export const TRANSFER_PATH = /^\/v1\/machines\/transfers\/[A-Za-z0-9_-]{8,64}$/;
export const BRANCH = /^(?!-)(?!.*\.\.)(?!.*\/\/)(?!.*@\{)(?!.*\.lock(?:\/|$))[A-Za-z0-9._/-]{1,200}(?<![./])$/;
export const SHA = /^[0-9a-f]{40,64}$/;
const PART_BYTES = 8 * 1024 * 1024;
const ATTEMPTS = 6;
const BASE_ARGS = ['-c', 'core.quotepath=off', '-c', 'color.ui=false', '-c', 'core.fsmonitor=false', '--no-pager'];

export type RunGit = (args: readonly string[]) => Promise<GitRun>;
type Fetch = typeof fetch;

export interface TransferDeps {
  /** The folders sessions may use (resolved), as `--root` gave them. */
  readonly roots: readonly string[];
  /** The hub this machine paired with: every transfer path is resolved against it. */
  readonly hubUrl: string;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly sandboxes: WorkerSandboxes | null;
  /** The project data folder the hub's brand names (`.acme`): where sync bundles and lane trees sit in a session's root. */
  readonly dataFolder: string;
  readonly fetch?: Fetch;
  /** The pause between attempts (tests shorten it). */
  readonly retryMs?: number;
}

class Fatal extends Error {}

const isInside = (root: string, candidate: string): boolean => {
  const relative = path.relative(root, candidate);
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
};

/** git as the login user, in `folder`, with the scrubbed environment. */
export function localGit(folder: string, env: Readonly<Record<string, string | undefined>>): RunGit {
  const scrubbed = { ...new EnvPolicy().build(env), GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0', LC_ALL: 'C' };
  return (args) =>
    new Promise((resolve, reject) => {
      const child = spawn('git', [...BASE_ARGS, ...args], {
        cwd: folder,
        env: scrubbed,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      let stdout = '';
      let stderr = '';
      child.stdout.on('data', (chunk: Buffer) => {
        if (stdout.length < 1_000_000) stdout += chunk.toString('utf8');
      });
      child.stderr.on('data', (chunk: Buffer) => {
        if (stderr.length < 2_000) stderr += chunk.toString('utf8');
      });
      child.once('error', reject);
      child.once('close', (code) => {
        resolve({ stdout, stderr: stderr.slice(0, 2_000), code });
      });
    });
}

export async function must(git: RunGit, step: string, args: readonly string[]): Promise<string> {
  const run = await git(args);
  if (run.code !== 0) throw new Error(say('worker.syncGit', { step, stderr: run.stderr.trim().slice(0, 300) }));
  return run.stdout;
}

const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
export const bundleName = (): string => `${randomBytes(12).toString('hex')}.bundle`;

/** The session's folder, inside an allowed root, and the git that runs where its commands run. */
export async function placeOf(open: SessionOpenMessage, deps: TransferDeps): Promise<{ folder: string; git: RunGit }> {
  const folder = await realpath(open.root);
  if (!deps.roots.some((root) => isInside(root, folder)))
    throw new Error(say('worker.rootRefused', { path: open.root }));
  if (open.placement === 'sandbox') {
    if (deps.sandboxes === null) throw new Error(say('worker.noSandboxes'));
    return { folder, git: sandboxGit(deps.sandboxes, folder, open.s) };
  }
  return { folder, git: localGit(folder, deps.env) };
}

export async function hasRepo(folder: string): Promise<boolean> {
  try {
    await lstat(path.join(folder, '.git'));
    return true;
  } catch {
    return false;
  }
}

function check(order: TransferMessage): void {
  const bad = (what: string): never => {
    throw new Error(say('worker.syncBadOrder', { what }));
  };
  // The frames road (a lease relayed through AutoHUB) carries no path and no token: the bytes ride the connection.
  if (order.road !== 'frames') {
    if (!TRANSFER_PATH.test(order.path)) bad('path');
    if (typeof order.token !== 'string' || order.token.length < 32) bad('token');
  }
  if (typeof order.branch !== 'string' || !BRANCH.test(order.branch)) bad('branch');
  // The order is JSON from the wire: its kind is checked, not trusted.
  const kind: string = order.kind;
  if (kind === 'clone') {
    const clone = order as TransferMessage & { kind: 'clone' };
    if (!SHA.test(clone.head) || !/^[0-9a-f]{64}$/.test(clone.sha256)) bad('head');
    if (!Number.isSafeInteger(clone.size) || clone.size <= 0) bad('size');
  } else if (kind === 'collect') {
    const collect = order as TransferMessage & { kind: 'collect' };
    if (!SHA.test(collect.base)) bad('base');
    if (!Number.isSafeInteger(collect.maxBytes) || collect.maxBytes <= 0) bad('maxBytes');
  } else bad('kind');
}

export async function download(
  url: string,
  order: { readonly token: string; readonly size: number; readonly sha256: string },
  dir: string,
  name: string,
  deps: TransferDeps,
): Promise<void> {
  const doFetch = deps.fetch ?? fetch;
  const handle = await openConfined(dir, name, 'create');
  const hash = createHash('sha256');
  let received = 0;
  try {
    for (let attempt = 0; received < order.size; attempt += 1) {
      if (attempt >= ATTEMPTS) throw new Error(say('worker.syncDownload', { reason: 'too many attempts' }));
      try {
        const response = await doFetch(url, {
          headers: {
            authorization: `Bearer ${order.token}`,
            ...(received > 0 ? { range: `bytes=${String(received)}-` } : {}),
          },
        });
        if ([401, 403, 404, 410].includes(response.status))
          throw new Fatal(say('worker.syncDownload', { reason: String(response.status) }));
        const resumed =
          response.status === 206 && response.headers.get('content-range')?.startsWith(`bytes ${String(received)}-`);
        if (!(response.status === 200 && received === 0) && resumed !== true) {
          await response.body?.cancel();
          throw new Error(String(response.status));
        }
        if (response.body === null) throw new Error('no body');
        for await (const chunk of response.body as AsyncIterable<Uint8Array>) {
          if (received + chunk.byteLength > order.size) throw new Fatal(say('worker.syncMismatch'));
          await handle.write(chunk);
          hash.update(chunk);
          received += chunk.byteLength;
        }
      } catch (error) {
        if (error instanceof Fatal) throw error;
        if (received < order.size) await pause(deps.retryMs ?? 500 * 2 ** attempt);
      }
    }
  } finally {
    await handle.close();
  }
  if (hash.digest('hex') !== order.sha256) throw new Error(say('worker.syncMismatch'));
}

/** A frames-road bundle (1.3 transfer in frames) written to `dir/name` as it arrives, then checked whole. */
export async function receiveTo(incoming: XferIncoming, dir: string, name: string): Promise<void> {
  const handle = await openConfined(dir, name, 'create');
  try {
    for await (const chunk of incoming) await handle.write(chunk);
  } catch (error) {
    incoming.fail(error instanceof Error ? error.message.slice(0, 300) : 'the bundle could not be written');
    throw error;
  } finally {
    await handle.close();
  }
  await incoming.done;
}

/** A bundle sent on the frames road (1.3 transfer in frames), straight from `dir/name`. */
export async function sendFrom(road: XferRoad, dir: string, name: string): Promise<void> {
  const handle = await openConfined(dir, name, 'read');
  try {
    await road.send(handle.createReadStream({ autoClose: false }) as AsyncIterable<Buffer>);
  } finally {
    await handle.close();
  }
}

export async function upload(
  url: string,
  token: string,
  dir: string,
  name: string,
  size: number,
  deps: TransferDeps,
): Promise<void> {
  const doFetch = deps.fetch ?? fetch;
  const handle = await openConfined(dir, name, 'read');
  try {
    let offset = 0;
    for (let failures = 0; offset < size;) {
      if (failures >= ATTEMPTS) throw new Error(say('worker.syncUpload', { reason: 'too many attempts' }));
      const part = Buffer.alloc(Math.min(PART_BYTES, size - offset));
      const { bytesRead } = await handle.read(part, 0, part.byteLength, offset);
      try {
        const response = await doFetch(`${url}?offset=${String(offset)}`, {
          method: 'PUT',
          headers: { authorization: `Bearer ${token}`, 'content-type': 'application/octet-stream' },
          body: part.subarray(0, bytesRead),
        });
        if (response.ok || response.status === 409) {
          const answer = (await response.json()) as { received?: unknown };
          if (typeof answer.received !== 'number') throw new Error('no offset');
          offset = answer.received;
          if (response.ok) failures = 0;
          else failures += 1;
          continue;
        }
        if ([401, 403, 404, 410, 413].includes(response.status))
          throw new Fatal(say('worker.syncUpload', { reason: String(response.status) }));
        throw new Error(String(response.status));
      } catch (error) {
        if (error instanceof Fatal) throw error;
        failures += 1;
        await pause(deps.retryMs ?? 500 * 2 ** failures);
      }
    }
  } finally {
    await handle.close();
  }
}

async function clone(
  order: TransferMessage & { kind: 'clone' },
  open: SessionOpenMessage,
  deps: TransferDeps,
  road: XferRoad | undefined,
): Promise<TransferResult> {
  const { folder, git } = await placeOf(open, deps);
  if (await hasRepo(folder)) throw new Error(say('worker.syncHasRepo'));
  const dir = await confinedDir(folder, [deps.dataFolder, 'sync']);
  const name = bundleName();
  if (road?.incoming) await receiveTo(road.incoming, dir, name);
  else await download(new URL(order.path, deps.hubUrl).toString(), order, dir, name, deps);
  let head: string;
  try {
    const bundle = `${deps.dataFolder}/sync/${name}`;
    await must(git, 'init', ['init', '-q']);
    await must(git, 'fetch', ['fetch', '-q', '--no-tags', bundle, `refs/heads/${order.branch}`]);
    await must(git, 'checkout', ['checkout', '-q', '-B', order.branch, 'FETCH_HEAD']);
    head = (await must(git, 'rev-parse', ['rev-parse', 'HEAD'])).trim();
  } finally {
    await unlink(path.join(dir, name)).catch(() => undefined);
  }
  if (head !== order.head) throw new Error(say('worker.syncLanded', { head, expected: order.head }));
  return { ok: true, head };
}

async function collect(
  order: TransferMessage & { kind: 'collect' },
  open: SessionOpenMessage,
  deps: TransferDeps,
  road: XferRoad | undefined,
): Promise<TransferResult> {
  const { folder, git } = await placeOf(open, deps);
  const dotGit = await lstat(path.join(folder, '.git')).catch(() => null);
  if (dotGit === null || dotGit.isSymbolicLink() || !dotGit.isDirectory()) throw new Error(say('worker.syncNoRepo'));
  const resolved = await git(['rev-parse', '--verify', '-q', `refs/heads/${order.branch}^{commit}`]);
  const head = resolved.stdout.trim();
  if (resolved.code !== 0 || !SHA.test(head)) throw new Error(say('worker.syncNoBranch', { branch: order.branch }));
  if (head === order.base) return { ok: true, head, size: 0 };
  const dir = await confinedDir(folder, [deps.dataFolder, 'collect']);
  const name = bundleName();
  try {
    await must(git, 'bundle', [
      'bundle',
      'create',
      '--quiet',
      `${deps.dataFolder}/collect/${name}`,
      `refs/heads/${order.branch}`,
      `^${order.base}`,
    ]);
    const handle = await openConfined(dir, name, 'read');
    const hash = createHash('sha256');
    let size = 0;
    try {
      for await (const chunk of handle.createReadStream({ autoClose: false }) as AsyncIterable<Buffer>) {
        size += chunk.byteLength;
        if (size > order.maxBytes) throw new Error(say('worker.syncTooBig', { size, max: order.maxBytes }));
        hash.update(chunk);
      }
    } finally {
      await handle.close();
    }
    if (road !== undefined) await sendFrom(road, dir, name);
    else await upload(new URL(order.path, deps.hubUrl).toString(), order.token, dir, name, size, deps);
    return { ok: true, head, size, sha256: hash.digest('hex') };
  } finally {
    await unlink(path.join(dir, name)).catch(() => undefined);
  }
}

/** The worker's `onTransfer` (packages/tool-host/src/wire/worker-side.ts). */
export function transferHandler(deps: TransferDeps) {
  return async (order: TransferMessage, open: SessionOpenMessage, road?: XferRoad): Promise<TransferResult> => {
    check(order);
    return order.kind === 'clone' ? clone(order, open, deps, road) : collect(order, open, deps, road);
  };
}
