/**
 * Working trees on this device (protocol 1.5, packages/tool-host/src/protocol/worker-trees.ts; devices D3–D7). A tree
 * is a git clone of a project branch, made from a bundle the hub serves over its HTTPS (never a local-path clone from
 * the share: git's ownership check refuses those, D4), in this device's TREES FOLDER at `<projectId>/<branch, / as _>`.
 *
 *  - The device knows a tree by its own git config: `cuck.tree` (the hub's id), `cuck.project`, `cuck.syncedCommit`
 *    (the canonical commit last brought in) and `cuck.inputs` (the local inputs the create declared). An order names
 *    a tree by its id ONLY, never a path: the device finds the folder whose `cuck.tree` is that id, so a forged order
 *    can at worst name a tree this device made itself (D6). Nothing outside the trees folder is ever touched.
 *  - `inventory` reports every tree there (its branch, head, uncommitted files, commits past the synced one, missing
 *    inputs) for the hub to reconcile its registry.
 *  - create: clone into a new folder, check out the branch, record the config, link (or copy) the declared local
 *    inputs from this device's own source for the project (`{command} tree inputs set`, ./tree-inputs.ts; D7: the hub
 *    never names or reads that folder; an input the device cannot provide is reported missing, never an error).
 *  - sync: an incremental bundle (`from..head`) into `refs/cuck/canonical/<branch>`, the checked-out branch moved
 *    when it is clean and has no commits of its own and the hub asked.
 *  - push: `base..branch` (or, with `wip`, the uncommitted files committed on a new branch without touching the
 *    working files or the tree's own branch) bundled and uploaded; whether it lands is the hub's collect's decision.
 *  - wipe: delete the folder, refusing uncommitted files unless told to discard, and a head other than the one the
 *    order names (when it names one).
 */
import { lstat, mkdir, readdir, realpath, rm, unlink } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import type { TreeInventoryMessage, TreeReport, TreeResult } from '../../../tool-host/src/protocol/worker-trees.ts';
import { TREE_GIT_CONFIG, TREE_INVENTORY_MAX } from '../../../tool-host/src/protocol/worker-trees.ts';
import type { TreeOrder } from '../../../tool-host/src/wire/worker-trees.ts';
import { confinedDir, openConfined } from '../../../tool-host/src/node/transfer-file.ts';
import { say } from '../copy.ts';
import {
  inputSourcesReport,
  linkInputsIntoDeviceTree,
  loadTreeInputs,
  missingInputsOfTree,
  workerDirOf,
} from './tree-inputs.ts';
import { BRANCH, bundleName, download, localGit, SHA, TRANSFER_PATH, upload, type TransferDeps } from './sync.ts';

export interface TreeDeps {
  /** This device's trees folder (resolved): every tree lives under it, nothing outside it is touched. */
  readonly treesRoot: string;
  readonly hubUrl: string;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly fetch?: typeof fetch;
  readonly retryMs?: number;
  /** The worker's own folder holding its local-input sources (D7, ./tree-inputs.ts); default `workerDirOf(env)`. */
  readonly workerDir?: string;
}

/** Where bundles wait while they move, inside the trees folder (never inside a tree). */
const TRANSFERS = '.transfers';
const SEGMENT = /^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/;
const ID = /^[A-Za-z0-9-]{1,100}$/;
const WIP_IDENTITY = {
  GIT_AUTHOR_NAME: 'Cuck Code',
  GIT_AUTHOR_EMAIL: 'trees@cuck.invalid',
  GIT_COMMITTER_NAME: 'Cuck Code',
  GIT_COMMITTER_EMAIL: 'trees@cuck.invalid',
};

class Refused extends Error {
  readonly reason: Extract<TreeResult, { ok: false }>['reason'];

  constructor(reason: Extract<TreeResult, { ok: false }>['reason'], message: string) {
    super(message);
    this.reason = reason;
  }
}

const bad = (what: string): never => {
  throw new Refused('error', say('worker.treeBadOrder', { what }));
};

function checkOrder(order: TreeOrder): void {
  if (typeof order.id !== 'string' || !ID.test(order.id)) bad('id');
  if (typeof order.treeId !== 'string' || !ID.test(order.treeId)) bad('treeId');
  // The order is JSON from the wire: its type is checked, not trusted.
  const type: string = order.type;
  if (order.type === 'tree.wipe') {
    if (typeof order.discard !== 'boolean') bad('discard');
    if (order.expectHead !== null && !SHA.test(order.expectHead)) bad('expectHead');
    return;
  }
  if (!TRANSFER_PATH.test(order.path)) bad('path');
  if (typeof order.token !== 'string' || order.token.length < 32) bad('token');
  if (!BRANCH.test(order.branch)) bad('branch');
  if (order.type === 'tree.create') {
    if (!ID.test(order.projectId)) bad('projectId');
    const parts = order.folder.split('/');
    if (parts.length !== 2 || !parts.every((part) => SEGMENT.test(part) && part !== '..')) bad('folder');
    if (parts[0] !== order.projectId) bad('folder');
    if (!SHA.test(order.base) || !SHA.test(order.head)) bad('head');
    if (!Number.isSafeInteger(order.size) || order.size <= 0 || !/^[0-9a-f]{64}$/.test(order.sha256)) bad('size');
    if (!Array.isArray(order.inputs) || order.inputs.length > 64) bad('inputs');
  } else if (order.type === 'tree.sync') {
    if (!SHA.test(order.from) || !SHA.test(order.head)) bad('head');
    if (!Number.isSafeInteger(order.size) || order.size <= 0 || !/^[0-9a-f]{64}$/.test(order.sha256)) bad('size');
  } else {
    if (type !== 'tree.push') bad('type');
    if (!SHA.test(order.base)) bad('base');
    if (!Number.isSafeInteger(order.maxBytes) || order.maxBytes <= 0) bad('maxBytes');
    if (order.wip !== null && (!BRANCH.test(order.wip.branch) || !order.wip.branch.startsWith('wip/'))) bad('wip');
  }
}

/** A folder that is a real directory (not a link) holding its own `.git` directory. */
async function ownRepo(folder: string): Promise<boolean> {
  const dir = await lstat(folder).catch(() => null);
  if (dir === null || dir.isSymbolicLink() || !dir.isDirectory()) return false;
  const dotGit = await lstat(path.join(folder, '.git')).catch(() => null);
  return dotGit !== null && !dotGit.isSymbolicLink() && dotGit.isDirectory();
}

const config = async (git: ReturnType<typeof localGit>, key: string): Promise<string | null> => {
  const run = await git(['config', '--local', '--get', key]);
  const value = run.stdout.trim();
  return run.code === 0 && value !== '' ? value : null;
};

async function gitOk(git: ReturnType<typeof localGit>, step: string, args: readonly string[]): Promise<string> {
  const run = await git(args);
  if (run.code !== 0)
    throw new Refused('error', say('worker.syncGit', { step, stderr: run.stderr.trim().slice(0, 300) }));
  return run.stdout;
}

export class DeviceTrees {
  readonly #deps: TreeDeps;
  readonly #transfer: TransferDeps;
  readonly #workerDir: string;

  constructor(deps: TreeDeps) {
    this.#deps = deps;
    this.#workerDir = deps.workerDir ?? workerDirOf(deps.env);
    // The bundle download and upload are sync's own (./sync.ts), over the same pinned HTTPS.
    this.#transfer = {
      roots: [deps.treesRoot],
      hubUrl: deps.hubUrl,
      env: deps.env,
      sandboxes: null,
      dataFolder: TRANSFERS,
      ...(deps.fetch === undefined ? {} : { fetch: deps.fetch }),
      ...(deps.retryMs === undefined ? {} : { retryMs: deps.retryMs }),
    };
  }

  #git(folder: string) {
    return localGit(folder, this.#deps.env);
  }

  /** Every folder under the trees folder that is a tree this device made (`cuck.tree`) or a lane clone (`cuck.lane`). */
  async #folders(): Promise<{ folder: string; treeId: string | null; laneId: string | null }[]> {
    const out: { folder: string; treeId: string | null; laneId: string | null }[] = [];
    const projects = await readdir(this.#deps.treesRoot).catch(() => []);
    for (const project of projects.sort()) {
      if (project.startsWith('.')) continue;
      const projectDir = path.join(this.#deps.treesRoot, project);
      const stat = await lstat(projectDir).catch(() => null);
      if (stat === null || stat.isSymbolicLink() || !stat.isDirectory()) continue;
      for (const name of (await readdir(projectDir).catch(() => [])).sort()) {
        const folder = path.join(projectDir, name);
        if (!(await ownRepo(folder))) continue;
        const git = this.#git(folder);
        const treeId = await config(git, TREE_GIT_CONFIG.tree);
        const laneId = await config(git, TREE_GIT_CONFIG.lane);
        if (treeId !== null || laneId !== null) out.push({ folder, treeId, laneId });
      }
    }
    return out;
  }

  /** The folder this device made as tree `treeId` (its `cuck.tree` says so), or null. */
  async #find(treeId: string): Promise<string | null> {
    for (const entry of await this.#folders()) if (entry.treeId === treeId) return entry.folder;
    return null;
  }

  async #report(folder: string): Promise<TreeReport> {
    const git = this.#git(folder);
    const synced = await config(git, TREE_GIT_CONFIG.syncedCommit);
    const branchRun = await git(['symbolic-ref', '--short', '-q', 'HEAD']);
    const headRun = await git(['rev-parse', '--verify', '-q', 'HEAD^{commit}']);
    const head = headRun.code === 0 ? headRun.stdout.trim() : null;
    const status = await git(['status', '--porcelain=v1', '-z', '--untracked-files=all', '--no-renames']);
    const dirty = status.stdout.split('\0').filter((line) => line.length > 3).length;
    let ahead: number | null = null;
    if (synced !== null && head !== null) {
      const counted = await git(['rev-list', '--count', `${synced}..${head}`]);
      ahead = counted.code === 0 ? Number(counted.stdout.trim()) : null;
    }
    const declared = await config(git, 'cuck.inputs');
    let inputs: string[];
    try {
      const parsed: unknown = declared === null ? [] : JSON.parse(declared);
      inputs = Array.isArray(parsed) ? parsed.filter((entry): entry is string => typeof entry === 'string') : [];
    } catch {
      inputs = [];
    }
    const missing = await missingInputsOfTree(folder, inputs);
    return {
      treeId: await config(git, TREE_GIT_CONFIG.tree),
      projectId: await config(git, TREE_GIT_CONFIG.project),
      laneId: await config(git, TREE_GIT_CONFIG.lane),
      folder,
      branch: branchRun.code === 0 ? branchRun.stdout.trim() || null : null,
      head,
      syncedCommit: synced,
      dirtyFiles: dirty,
      aheadOfSynced: ahead,
      missingInputs: [...missing],
    };
  }

  /** The device's COMPLETE list of trees (at most TREE_INVENTORY_MAX: then `complete` is false). */
  async inventory(): Promise<Omit<TreeInventoryMessage, 'type'>> {
    const folders = await this.#folders();
    const trees: TreeReport[] = [];
    for (const entry of folders.slice(0, TREE_INVENTORY_MAX)) trees.push(await this.#report(entry.folder));
    const inputSources = inputSourcesReport(await loadTreeInputs(this.#workerDir));
    return { trees, complete: folders.length <= TREE_INVENTORY_MAX, inputSources };
  }

  /** One hub order; a refusal is an answer, never a throw. */
  async run(order: TreeOrder): Promise<TreeResult> {
    try {
      checkOrder(order);
      switch (order.type) {
        case 'tree.create':
          return await this.#create(order);
        case 'tree.sync':
          return await this.#sync(order);
        case 'tree.push':
          return await this.#push(order);
        case 'tree.wipe':
          return await this.#wipe(order);
      }
    } catch (error) {
      if (error instanceof Refused) return { ok: false, reason: error.reason, error: error.message.slice(0, 500) };
      return { ok: false, reason: 'error', error: error instanceof Error ? error.message.slice(0, 500) : 'failed' };
    }
  }

  async #fetchBundle(order: { path: string; token: string; size: number; sha256: string }): Promise<string> {
    const dir = await confinedDir(this.#deps.treesRoot, [TRANSFERS]);
    const name = bundleName();
    await download(new URL(order.path, this.#deps.hubUrl).toString(), order, dir, name, this.#transfer);
    return path.join(dir, name);
  }

  async #create(order: Extract<TreeOrder, { type: 'tree.create' }>): Promise<TreeResult> {
    const [project = '', name = ''] = order.folder.split('/');
    const projectDir = await confinedDir(this.#deps.treesRoot, [project]);
    const folder = path.join(projectDir, name);
    if ((await lstat(folder).catch(() => null)) !== null)
      throw new Refused('exists', say('worker.treeExists', { folder: order.folder }));
    if ((await this.#find(order.treeId)) !== null)
      throw new Refused('exists', say('worker.treeExists', { folder: order.folder }));
    const bundle = await this.#fetchBundle(order);
    await mkdir(folder);
    const git = this.#git(folder);
    try {
      await gitOk(git, 'init', ['init', '-q']);
      await gitOk(git, 'fetch', ['fetch', '-q', '--no-tags', bundle, `refs/heads/${order.branch}`]);
      await gitOk(git, 'checkout', ['checkout', '-q', '-B', order.branch, 'FETCH_HEAD']);
      await gitOk(git, 'config', ['config', '--local', TREE_GIT_CONFIG.tree, order.treeId]);
      await gitOk(git, 'config', ['config', '--local', TREE_GIT_CONFIG.project, order.projectId]);
      await gitOk(git, 'config', ['config', '--local', TREE_GIT_CONFIG.syncedCommit, order.base]);
      const declared = order.inputs.map((input) => input.path).filter((input) => typeof input === 'string');
      await gitOk(git, 'config', ['config', '--local', 'cuck.inputs', JSON.stringify(declared)]);
    } catch (error) {
      await rm(folder, { recursive: true, force: true });
      throw error;
    } finally {
      await unlink(bundle).catch(() => undefined);
    }
    const head = (await gitOk(git, 'rev-parse', ['rev-parse', 'HEAD'])).trim();
    if (head !== order.head) {
      await rm(folder, { recursive: true, force: true });
      throw new Refused('error', say('worker.syncLanded', { head, expected: order.head }));
    }
    // D7: linked (or copied) from this device's own source by the shared linker, which also keeps each link out of
    // `git status` (the inputs are local data, never the tree's own changes). A gap is reported, never an error.
    const { linked } = await linkInputsIntoDeviceTree({
      workerDir: this.#workerDir,
      projectId: order.projectId,
      treeDir: folder,
      orders: order.inputs.filter((input) => typeof input.path === 'string'),
    });
    return { ok: true, tree: await this.#report(folder), linkedInputs: [...linked] };
  }

  async #sync(order: Extract<TreeOrder, { type: 'tree.sync' }>): Promise<TreeResult> {
    const folder = await this.#find(order.treeId);
    if (folder === null) throw new Refused('not_cuck_tree', say('worker.treeNotCuck', { treeId: order.treeId }));
    const git = this.#git(folder);
    const synced = await config(git, TREE_GIT_CONFIG.syncedCommit);
    if (synced !== order.from) throw new Refused('changed', say('worker.treeChanged', { what: 'cuck.syncedCommit' }));
    const bundle = await this.#fetchBundle(order);
    const ref = `refs/cuck/canonical/${order.branch}`;
    try {
      await gitOk(git, 'fetch', ['fetch', '-q', '--no-tags', bundle, `+refs/heads/${order.branch}:${ref}`]);
    } finally {
      await unlink(bundle).catch(() => undefined);
    }
    const landed = (await gitOk(git, 'rev-parse', ['rev-parse', ref])).trim();
    if (landed !== order.head)
      throw new Refused('error', say('worker.syncLanded', { head: landed, expected: order.head }));
    const fetched = Number(
      (await gitOk(git, 'rev-list', ['rev-list', '--count', `${order.from}..${order.head}`])).trim(),
    );
    let fastForwarded = false;
    if (order.fastForward) {
      const before = await this.#report(folder);
      // Clean, and nothing of its own past the synced commit: the branch can follow the canonical one.
      if (before.dirtyFiles === 0 && before.head === order.from && fetched > 0) {
        await gitOk(git, 'merge', ['merge', '-q', '--ff-only', ref]);
        fastForwarded = true;
      }
    }
    await gitOk(git, 'config', ['config', '--local', TREE_GIT_CONFIG.syncedCommit, order.head]);
    return { ok: true, tree: await this.#report(folder), fetched, fastForwarded };
  }

  /** Commits the tree's uncommitted files on a new branch without touching its index, files or own branch. */
  async #wipCommit(folder: string, branch: string, message: string): Promise<void> {
    const git = this.#git(folder);
    const exists = await git(['rev-parse', '--verify', '-q', `refs/heads/${branch}`]);
    if (exists.code === 0) throw new Refused('error', say('worker.treeWipExists', { branch }));
    const gitDir = (await gitOk(git, 'rev-parse', ['rev-parse', '--path-format=absolute', '--git-dir'])).trim();
    const index = path.join(gitDir, 'cuck-wip-index');
    const withIndex = localGit(folder, { ...this.#deps.env, GIT_INDEX_FILE: index, ...WIP_IDENTITY });
    try {
      await gitOk(withIndex, 'read-tree', ['read-tree', 'HEAD']);
      await gitOk(withIndex, 'add', ['add', '-A', '--', '.']);
      const tree = (await gitOk(withIndex, 'write-tree', ['write-tree'])).trim();
      const commit = (await gitOk(withIndex, 'commit-tree', ['commit-tree', tree, '-p', 'HEAD', '-m', message])).trim();
      await gitOk(git, 'update-ref', ['update-ref', `refs/heads/${branch}`, commit, '0'.repeat(commit.length)]);
    } finally {
      await unlink(index).catch(() => undefined);
    }
  }

  async #push(order: Extract<TreeOrder, { type: 'tree.push' }>): Promise<TreeResult> {
    const folder = await this.#find(order.treeId);
    if (folder === null) throw new Refused('not_cuck_tree', say('worker.treeNotCuck', { treeId: order.treeId }));
    const git = this.#git(folder);
    const current = (await git(['symbolic-ref', '--short', '-q', 'HEAD'])).stdout.trim();
    // A tree pushes only its own branch (or the wip branch of it): never another branch it happens to hold.
    const own = order.wip === null ? order.branch : order.wip.branch;
    if (current !== order.branch || (order.wip !== null && !order.wip.branch.endsWith(`/${current}`)))
      throw new Refused('error', say('worker.treeOtherBranch', { treeId: order.treeId, held: current, branch: own }));
    if (order.wip !== null) await this.#wipCommit(folder, order.wip.branch, order.wip.message);
    const head = (await gitOk(git, 'rev-parse', ['rev-parse', `refs/heads/${own}`])).trim();
    if (head === order.base) return { ok: true, tree: await this.#report(folder), size: 0, branch: own };
    const dir = await confinedDir(this.#deps.treesRoot, [TRANSFERS]);
    const name = bundleName();
    try {
      await gitOk(git, 'bundle', [
        'bundle',
        'create',
        '--quiet',
        path.join(dir, name),
        `refs/heads/${own}`,
        `^${order.base}`,
      ]);
      const handle = await openConfined(dir, name, 'read');
      const hash = createHash('sha256');
      let size = 0;
      try {
        for await (const chunk of handle.createReadStream({ autoClose: false }) as AsyncIterable<Buffer>) {
          size += chunk.byteLength;
          if (size > order.maxBytes)
            throw new Refused('too_large', say('worker.syncTooBig', { size, max: order.maxBytes }));
          hash.update(chunk);
        }
      } finally {
        await handle.close();
      }
      await upload(new URL(order.path, this.#deps.hubUrl).toString(), order.token, dir, name, size, this.#transfer);
      return { ok: true, tree: await this.#report(folder), size, sha256: hash.digest('hex'), branch: own };
    } finally {
      await unlink(path.join(dir, name)).catch(() => undefined);
    }
  }

  async #wipe(order: Extract<TreeOrder, { type: 'tree.wipe' }>): Promise<TreeResult> {
    const folder = await this.#find(order.treeId);
    if (folder === null) {
      // Not made here as that tree: refused (D6), whatever folder the hub thinks it is.
      throw new Refused('not_cuck_tree', say('worker.treeNotCuck', { treeId: order.treeId }));
    }
    // `discard` lets uncommitted files go; a named `expectHead` is checked either way (a save sends it with discard:
    // the files it just saved go with the folder, but a commit made since is refused).
    if (!order.discard || order.expectHead !== null) {
      const now = await this.#report(folder);
      if (!order.discard && now.dirtyFiles > 0)
        throw new Refused('dirty', say('worker.treeDirty', { count: now.dirtyFiles }));
      if (order.expectHead !== null && now.head !== order.expectHead)
        throw new Refused('changed', say('worker.treeChanged', { what: 'HEAD' }));
    }
    // Inside the trees folder, a real directory: the last check before anything is deleted.
    const real = await realpath(folder);
    const relative = path.relative(this.#deps.treesRoot, real);
    if (
      relative === '' ||
      relative.startsWith('..') ||
      path.isAbsolute(relative) ||
      relative.split(path.sep).length !== 2
    )
      throw new Refused('not_cuck_tree', say('worker.treeNotCuck', { treeId: order.treeId }));
    await rm(real, { recursive: true, force: true });
    return { ok: true, tree: null };
  }
}

/** The worker's `trees` (packages/tool-host/src/wire/worker-side.ts): this device's trees folder, made if missing. */
export async function deviceTrees(deps: Omit<TreeDeps, 'treesRoot'> & { readonly treesRoot: string }) {
  await mkdir(deps.treesRoot, { recursive: true });
  return new DeviceTrees({ ...deps, treesRoot: await realpath(deps.treesRoot) });
}
