/**
 * Lanes on workers (A3.13; DESIGN § Worktrees › Where the repository lives: "on a worker, a clone fetched from the
 * hub over the tunnel, which pushes its branch back"). Protocol 1.3 `lane.clone` / `lane.push` → `lane.result`.
 *
 * A lane is a folder of its own under the session's root, `<data folder>/lanes/<folder>` (the hub names the folder; it is a
 * NAME, never a path), so one lease can hold several lanes and none of them is the session's own tree. Like sync and
 * collect (./sync.ts), git never rides the worker socket: the bundle moves over the hub's HTTPS with a one-transfer
 * token, and git runs where the session's commands run (the login user, or the session's container).
 *
 *  - clone: only into a folder that does not exist yet, at exactly the commit the hub named; the clone records which
 *    lane and branch it holds (`cuck.lane`, `cuck.laneBranch` in its own git config).
 *  - push: only from the folder that holds THAT lane, and only its own branch: an order naming another branch is
 *    refused here (the hub refuses it too, and its git service takes nothing but the named branch).
 */
import { createHash } from 'node:crypto';
import { lstat, mkdir, readdir, unlink } from 'node:fs/promises';
import path from 'node:path';
import { confinedDir, openConfined } from '../../../tool-host/src/node/transfer-file.ts';
import type { LaneCloneMessage, LanePushMessage, LaneResult } from '../../../tool-host/src/protocol/worker-frames.ts';
import type { SessionOpenMessage } from '../../../tool-host/src/protocol/worker.ts';
import { say } from '../copy.ts';
import type { XferRoad } from '../../../tool-host/src/wire/worker-xfer.ts';
import {
  BRANCH,
  bundleName,
  download,
  must,
  placeOf,
  receiveTo,
  sendFrom,
  SHA,
  TRANSFER_PATH,
  upload,
  type TransferDeps,
} from './sync.ts';

/** Where a session's lanes live, relative to its root (the brand's data folder, `lanes/`). */
export const lanesDirOf = (dataFolder: string): readonly [string, string] => [dataFolder, 'lanes'];

/** git inside one lane folder, through the session's git (`-C`, so a sandbox's git works the same way). */
const inLane = (dataFolder: string, folder: string) => (args: readonly string[]) => [
  '-C',
  [...lanesDirOf(dataFolder), folder].join('/'),
  ...args,
];

function check(order: LaneCloneMessage | LanePushMessage): void {
  const bad = (what: string): never => {
    throw new Error(say('worker.syncBadOrder', { what }));
  };
  if (order.road !== 'frames') {
    if (!TRANSFER_PATH.test(order.path)) bad('path');
    if (order.token.length < 32) bad('token');
  }
  if (!BRANCH.test(order.branch)) bad('branch');
  if (!SHA.test(order.base)) bad('base');
}

/** The lane folder holding `laneId` in this session, and the branch it was cloned for; null when none does. */
async function findLane(
  dataFolder: string,
  root: string,
  git: (args: readonly string[]) => Promise<{ stdout: string; code: number | null }>,
  laneId: string,
): Promise<{ folder: string; branch: string } | null> {
  let names: string[];
  try {
    names = await readdir(path.join(root, ...lanesDirOf(dataFolder)));
  } catch {
    return null;
  }
  for (const folder of names) {
    const stat = await lstat(path.join(root, ...lanesDirOf(dataFolder), folder)).catch(() => null);
    if (stat === null || stat.isSymbolicLink() || !stat.isDirectory()) continue;
    // Its own repository only: without one, `git -C` would read the config of a repository around the root.
    const own = await lstat(path.join(root, ...lanesDirOf(dataFolder), folder, '.git')).catch(() => null);
    if (own === null || own.isSymbolicLink() || !own.isDirectory()) continue;
    const held = await git(inLane(dataFolder, folder)(['config', '--local', '--get', 'cuck.lane']));
    if (held.code !== 0 || held.stdout.trim() !== laneId) continue;
    const branch = await git(inLane(dataFolder, folder)(['config', '--local', '--get', 'cuck.laneBranch']));
    return { folder, branch: branch.stdout.trim() };
  }
  return null;
}

async function clone(
  order: LaneCloneMessage,
  open: SessionOpenMessage,
  deps: TransferDeps,
  road: XferRoad | undefined,
): Promise<LaneResult> {
  const { folder: root, git } = await placeOf(open, deps);
  const lanes = await confinedDir(root, lanesDirOf(deps.dataFolder));
  if (await findLane(deps.dataFolder, root, git, order.laneId))
    throw new Error(say('worker.laneExists', { folder: order.folder }));
  if ((await lstat(path.join(lanes, order.folder)).catch(() => null)) !== null)
    throw new Error(say('worker.laneExists', { folder: order.folder }));
  await mkdir(path.join(lanes, order.folder));
  const lane = inLane(deps.dataFolder, order.folder);
  const dir = await confinedDir(root, [deps.dataFolder, 'sync']);
  const name = bundleName();
  if (road?.incoming) await receiveTo(road.incoming, dir, name);
  else await download(new URL(order.path, deps.hubUrl).toString(), order, dir, name, deps);
  let head: string;
  try {
    // The bundle sits in the session's `<data folder>/sync/`, two folders above the lane's own tree.
    const bundle = `../../sync/${name}`;
    await must(git, 'init', lane(['init', '-q']));
    await must(git, 'fetch', lane(['fetch', '-q', '--no-tags', bundle, `refs/heads/${order.branch}`]));
    await must(git, 'checkout', lane(['checkout', '-q', '-B', order.branch, 'FETCH_HEAD']));
    await must(git, 'config', lane(['config', '--local', 'cuck.lane', order.laneId]));
    await must(git, 'config', lane(['config', '--local', 'cuck.laneBranch', order.branch]));
    head = (await must(git, 'rev-parse', lane(['rev-parse', 'HEAD']))).trim();
  } finally {
    await unlink(path.join(dir, name)).catch(() => undefined);
  }
  if (head !== order.head) throw new Error(say('worker.syncLanded', { head, expected: order.head }));
  return { ok: true, head };
}

async function push(
  order: LanePushMessage,
  open: SessionOpenMessage,
  deps: TransferDeps,
  road: XferRoad | undefined,
): Promise<LaneResult> {
  const { folder: root, git } = await placeOf(open, deps);
  const found = await findLane(deps.dataFolder, root, git, order.laneId);
  if (found === null) throw new Error(say('worker.laneUnknown', { laneId: order.laneId }));
  if (found.branch !== order.branch)
    throw new Error(say('worker.laneOtherBranch', { laneId: order.laneId, held: found.branch, branch: order.branch }));
  const lane = inLane(deps.dataFolder, found.folder);
  const resolved = await git(lane(['rev-parse', '--verify', '-q', `refs/heads/${order.branch}^{commit}`]));
  const head = resolved.stdout.trim();
  if (resolved.code !== 0 || !SHA.test(head)) throw new Error(say('worker.syncNoBranch', { branch: order.branch }));
  if (head === order.base) return { ok: true, head, size: 0 };
  const dir = await confinedDir(root, [deps.dataFolder, 'collect']);
  const name = bundleName();
  try {
    await must(
      git,
      'bundle',
      lane(['bundle', 'create', '--quiet', `../../collect/${name}`, `refs/heads/${order.branch}`, `^${order.base}`]),
    );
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

/** The worker's `onLane` (packages/tool-host/src/wire/worker-side.ts). */
export function laneHandler(deps: TransferDeps) {
  return async (
    order: LaneCloneMessage | LanePushMessage,
    open: SessionOpenMessage,
    road?: XferRoad,
  ): Promise<LaneResult> => {
    check(order);
    return order.type === 'lane.clone' ? clone(order, open, deps, road) : push(order, open, deps, road);
  };
}
