/**
 * Protocol 1.5: working trees on devices (2026-11-21, decisions D4–D7; the hub's side of the registry is
 * src/api/contract/worktrees.ts). Types only; the checks and handlers are the device lanes'. A device is a paired
 * worker; these frames are DEVICE-level (no `s`: a tree outlives every session and lease), each answered by one
 * `tree.result` under the order's `id`:
 *
 *  - `tree.inventory` (worker → hub): the device's COMPLETE list of Cuck Code working trees, sent first after `resume`
 *    on every (re)connect and again whenever a tree changes (made, synced, pushed, wiped, or found changed on disk;
 *    at most once every TREE_INVENTORY_MIN_INTERVAL_MS). A tree the hub registered that a complete list does not hold
 *    becomes `missing`; one it holds that the hub does not know is adopted. A Cuck Code tree is a git working tree
 *    under the device's trees folder whose config has `cuck.tree` (made by `tree.create`) or `cuck.lane` (a lane clone
 *    from before 1.5, reported with `treeId` null so the hub can adopt it).
 *  - `tree.create` (hub → worker): make a tree in the device's trees folder: clone the bundle (fetched over the hub's
 *    HTTPS like 1.2's `transfer`: `path` + a one-transfer `token`), check out `branch`, record `cuck.tree`,
 *    `cuck.project` and `cuck.syncedCommit` in its git config, and link (or copy) the declared local inputs from the
 *    device's own source folder for that project (D7: the source is the device's setting, never named by the hub; an
 *    input it cannot provide is reported missing, never an error).
 *  - `tree.sync` (hub → worker): an INCREMENTAL bundle (`from..head`, `from` being the tree's `cuck.syncedCommit`) is
 *    fetched into `refs/cuck/canonical/<branch>`; with `fastForward` the checked-out branch moves too when it is clean
 *    and has no commits of its own. `cuck.syncedCommit` becomes `head` either way.
 *  - `tree.push` (hub → worker): bundle `base..branch` (at most `maxBytes`) and upload it; the hub collects it by its
 *    own rules (server/features/git/collect.ts). With `wip`, the tree's uncommitted files are first committed on a
 *    new branch `wip.branch` (subject `wip.message`) and that branch is bundled instead; the tree's own branch and
 *    working files are left as they were.
 *  - `tree.wipe` (hub → worker): delete the tree's folder and its git worktree registration. The device deletes ONLY a
 *    folder inside its own trees folder whose git config's `cuck.tree` is `treeId` (`not_cuck_tree` otherwise): never
 *    a path the hub names. Without `discard` it refuses a tree with uncommitted files (`dirty`); with or without it, a
 *    tree whose branch is not at a named `expectHead` (`changed`: it gained commits since the hub's last look, or since
 *    the save the hub just made of it). A tree a session is working in is `busy`.
 *
 * Transfer road: HTTPS only in 1.5 (a lease relayed through AutoHUB, which can carry only frames, announces
 * `tree.inventory`, `tree.wipe` and `tree.result` and not the three that move bytes). Negotiated like 1.3's frames
 * (./negotiate.ts): a hub sends one only to a peer that speaks 1.5 AND announces it, so an older worker never sees one.
 * A wipe for an offline device waits in the hub's durable queue and is sent after its next `tree.inventory`.
 */

/** The most trees one inventory names; a device with more reports the newest and the hub marks none missing. */
export const TREE_INVENTORY_MAX = 500;
/** A device sends a changed inventory at most this often (the first after a connect is never delayed). */
export const TREE_INVENTORY_MIN_INTERVAL_MS = 5_000;
/** The git config keys a device writes in a tree it makes (and reads to know it made it). */
export const TREE_GIT_CONFIG = {
  tree: 'cuck.tree',
  project: 'cuck.project',
  syncedCommit: 'cuck.syncedCommit',
  /** Written by lane clones before 1.5 (packages/cli/src/worker/lanes.ts). */
  lane: 'cuck.lane',
} as const;

/** One Cuck Code tree as its device sees it. */
export interface TreeReport {
  /** `cuck.tree`; null for a pre-1.5 lane clone (`cuck.lane` set), which the hub adopts. */
  readonly treeId: string | null;
  /** `cuck.project`; null when not recorded. */
  readonly projectId: string | null;
  /** `cuck.lane`; null when not a lane clone. */
  readonly laneId: string | null;
  /** The folder on the device (absolute there). Shown by the hub, never sent back as an order's target. */
  readonly folder: string;
  /** The checked-out branch; null when detached. */
  readonly branch: string | null;
  /** HEAD's commit; null in a repository with no commit. */
  readonly head: string | null;
  /** `cuck.syncedCommit`: the canonical commit last brought in; null when not recorded. */
  readonly syncedCommit: string | null;
  /** Modified, staged and untracked files, not ignored. */
  readonly dirtyFiles: number;
  /** Commits on `branch` not reachable from `syncedCommit` (null when either is unknown). */
  readonly aheadOfSynced: number | null;
  /** Declared local inputs (as the create named them) the tree lacks now. */
  readonly missingInputs: readonly string[];
}

export interface TreeInventoryMessage {
  readonly type: 'tree.inventory';
  readonly trees: readonly TreeReport[];
  /** False when the device has more than TREE_INVENTORY_MAX trees (the hub then marks none missing). */
  readonly complete: boolean;
  /**
   * Whether the device has a local-inputs source set per project (projectId → set); the folder itself is never sent.
   * A built-in worker (no sources of its own: the server keeps them, `TreeCreateMessage.source`) sends `{}`.
   */
  readonly inputSources: Readonly<Record<string, boolean>>;
}

interface TreeOrderBase {
  /** The operation's id (a queued one's queue row): the `tree.result` answers under it. */
  readonly id: string;
  readonly treeId: string;
}

/** How a declared local input reaches a new tree: a symlink to the device's source, or a copy of it. */
export interface TreeInputOrder {
  /** Relative to the repository's root, as the project declares it (globs allowed: src/api/contract/worktrees.ts › isWorktreeInputPath). */
  readonly path: string;
  readonly mode: 'link' | 'copy';
}

export interface TreeCreateMessage extends TreeOrderBase {
  readonly type: 'tree.create';
  readonly projectId: string;
  /**
   * Where under the device's trees folder: `<projectId>/<branch with / as _>` (contract `worktreeFolderName`), a
   * relative name of at most two segments, never absolute, never `..`. The device refuses one that exists.
   */
  readonly folder: string;
  readonly branch: string;
  /** The canonical commit the branch starts from (recorded as `cuck.syncedCommit`). */
  readonly base: string;
  /** The bundle's tip on `branch` (equal to `base` for a new branch). */
  readonly head: string;
  /** The hub's transfer endpoint (a PATH on the hub the worker paired with) and its one-transfer bearer. */
  readonly path: string;
  readonly token: string;
  readonly size: number;
  readonly sha256: string;
  readonly inputs: readonly TreeInputOrder[];
  /**
   * The local-input source the SERVER keeps for this device and project, sent only to a built-in worker (a machine
   * paired through its linked AutoHUB, `pairedVia: 'hub'`: it runs inside the AutoHUB agent and has no CLI to keep a
   * source of its own; src/api/contract/worktrees.ts › DeviceInputSource). Absent: the device's own setting (or none).
   * An optional field (a minor change may add one), so no version bump. Rules:
   *  - a worker that keeps its own sources (the CLI's `tree-inputs.json`) IGNORES it: its own setting decides;
   *  - a worker that uses it checks `root`, every `paths` folder and every resolved input location under them with
   *    ./input-sources.ts › inputSourceRefusal (a folder linked whole: inputLocationRefusal, which also refuses a
   *    folder that holds a refused one), on the path as sent AND its real path; a refused folder is no source
   *    (its inputs are reported in `missingInputs`), never an error;
   *  - it serves this create only: the worker never stores it.
   */
  readonly source?: TreeInputSourceOrder;
}

/**
 * A server-kept local-input source for one project on one device (the same shape the CLI keeps on its device,
 * packages/tool-host/src/node/tree-inputs.ts › TreeInputSource): one folder holding the inputs at their declared
 * places, and/or one folder per declared input path. Folders are absolute on the DEVICE.
 */
export interface TreeInputSourceOrder {
  readonly root: string | null;
  /** Declared input path (src/api/contract/worktrees.ts › isWorktreeInputPath) → its folder on the device. */
  readonly paths: Readonly<Record<string, string>>;
}

export interface TreeSyncMessage extends TreeOrderBase {
  readonly type: 'tree.sync';
  /** The canonical branch the commits are on. */
  readonly branch: string;
  /** The bundle's prerequisite: the tree's `cuck.syncedCommit` as the hub knows it (`changed` when it differs). */
  readonly from: string;
  readonly head: string;
  readonly path: string;
  readonly token: string;
  readonly size: number;
  readonly sha256: string;
  readonly fastForward: boolean;
}

export interface TreePushMessage extends TreeOrderBase {
  readonly type: 'tree.push';
  /** The tree's branch to bundle (with `wip`, the branch the uncommitted files go on instead: `wip.branch`). */
  readonly branch: string;
  /** The canonical commit the hub has (the bundle is `base..branch`). */
  readonly base: string;
  readonly maxBytes: number;
  readonly path: string;
  readonly token: string;
  /** Commit uncommitted files on a new branch first (contract `wipBranchFor`, `WIP_COMMIT_SUBJECT`); null: do not. */
  readonly wip: { readonly branch: string; readonly message: string } | null;
}

export interface TreeWipeMessage extends TreeOrderBase {
  readonly type: 'tree.wipe';
  /** Delete it whatever uncommitted files it holds (the person chose discard, or they were saved first). */
  readonly discard: boolean;
  /** The branch's commit the hub knows is safe to lose (in the canonical repo), checked with or without `discard`; null: no commit check. */
  readonly expectHead: string | null;
}

export type TreeOp = 'create' | 'sync' | 'push' | 'wipe';

/**
 * Why a device did not do a tree order: the folder is not a tree it made (or the order's `treeId` is not in it), it
 * is gone, it holds uncommitted files, it changed since the hub's look, a session works in it, the branch diverged
 * (sync), the bundle was over its bound, the folder exists (create), or anything else (`error` says what).
 */
export const TREE_REFUSALS = [
  'not_cuck_tree',
  'not_found',
  'dirty',
  'changed',
  'busy',
  'diverged',
  'too_large',
  'exists',
  'error',
] as const;
export type TreeRefusal = (typeof TREE_REFUSALS)[number];

export type TreeResult =
  | {
      readonly ok: true;
      /** The tree after the order; null after a wipe. */
      readonly tree: TreeReport | null;
      /** sync: commits fetched, and whether the branch moved. */
      readonly fetched?: number;
      readonly fastForwarded?: boolean;
      /** push: the uploaded bundle (size 0 and no hash when nothing was past `base`), and the branch it carries. */
      readonly size?: number;
      readonly sha256?: string;
      readonly branch?: string;
      /** create: the inputs linked or copied. */
      readonly linkedInputs?: readonly string[];
    }
  | { readonly ok: false; readonly reason: TreeRefusal; readonly error: string };

export type TreeResultMessage = {
  readonly type: 'tree.result';
  readonly id: string;
  readonly treeId: string;
  readonly op: TreeOp;
} & TreeResult;

export type WorkerFrame15 =
  TreeInventoryMessage | TreeCreateMessage | TreeSyncMessage | TreePushMessage | TreeWipeMessage | TreeResultMessage;
export type WorkerFrame15Type = WorkerFrame15['type'];

/** The 1.5 frames, each with who sends it. */
export const WORKER_FRAMES_1_5 = {
  'tree.inventory': 'worker',
  'tree.create': 'hub',
  'tree.sync': 'hub',
  'tree.push': 'hub',
  'tree.wipe': 'hub',
  'tree.result': 'worker',
} as const satisfies Readonly<Record<WorkerFrame15Type, 'hub' | 'worker'>>;

/** The frames a device announces to have working trees at all (the three that move bytes come on top, HTTPS road). */
export const TREE_BASE_FRAMES = [
  'tree.inventory',
  'tree.wipe',
  'tree.result',
] as const satisfies readonly WorkerFrame15Type[];

/** The frames that move bytes over the hub's HTTPS (announced together, never on a frames-only relayed lease). */
export const TREE_TRANSFER_FRAMES = [
  'tree.create',
  'tree.sync',
  'tree.push',
] as const satisfies readonly WorkerFrame15Type[];

export function isWorkerFrame15Type(type: unknown): type is WorkerFrame15Type {
  return typeof type === 'string' && Object.hasOwn(WORKER_FRAMES_1_5, type);
}
