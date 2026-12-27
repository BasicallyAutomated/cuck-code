/**
 * Working trees on devices (2026-11-21; decisions D1–D8). Types and pure
 * helpers only; the endpoints are in ./machines.ts (`machinesApi`, the per-device and per-project routes below) and
 * the device side of the wire is packages/tool-host/src/protocol/worker-trees.ts.
 *
 *  - The CANONICAL repository of a project (its folder under PROJECTS_ROOT, the share or wherever it is configured)
 *    holds the main branch. It is never a working tree here and can never be wiped through these routes (D1, D6).
 *  - Everything else is a WORKING TREE in one registry (`code_worktrees`, server/features/machines/migrations): on the
 *    hub under WORKTREES_ROOT (`<WORKTREES_ROOT>/<projectId>/<worktreeFolderName(branch)>`, made with `git worktree
 *    add` from the canonical repo, D2), a legacy one under `<project>/<data folder>/worktrees` (listed and wipeable,
 *    never created there any more), or on a paired DEVICE (a machine, D3) cloned from a git bundle (D4).
 *  - Devices report their trees (`tree.inventory`); the hub reconciles: a registered tree a device no longer has
 *    becomes `missing`, an unregistered Cuck Code tree it reports is adopted (D5).
 *  - A wipe of a tree on an offline device is QUEUED durably and runs when it next connects. A tree holding work
 *    (`treeHoldsWork`) is never wiped silently: the person picks `save` or `discard` (D6). Every wipe is audited.
 *  - A project may list gitignored LOCAL INPUTS a tree needs (a large folder of original assets); each device links or
 *    copies them from a source folder it keeps itself. The hub never reads those folders; a missing input is
 *    reported per tree, never fatal (D7).
 *
 * Routes (machinesApi):
 *
 *   listProjectWorktrees   GET   /v1/code/projects/:projectId/worktrees                 → ProjectWorktrees
 *   getWorktree            GET   /v1/code/projects/:projectId/worktrees/:treeId         → WorkingTree
 *   createWorktree         POST  /v1/code/projects/:projectId/worktrees                 CreateWorkingTreeRequest → WorkingTree
 *   syncWorktree           POST  /v1/code/projects/:projectId/worktrees/:treeId/sync    SyncWorkingTreeRequest → SyncWorkingTreeResult
 *   pushWorktree           POST  /v1/code/projects/:projectId/worktrees/:treeId/push    PushWorkingTreeRequest → PushWorkingTreeResult
 *   wipeWorktree           POST  /v1/code/projects/:projectId/worktrees/:treeId/wipe    WipeWorkingTreesRequest → WipeWorkingTreesAnswer (scope tree)
 *   wipeProjectWorktrees   POST  /v1/code/projects/:projectId/worktrees/wipe            WipeWorkingTreesRequest → WipeWorkingTreesAnswer (scope project)
 *   listDeviceWorktrees    GET   /v1/machines/:machineId/worktrees                      → DeviceWorktrees (`hub` for the hub)
 *   wipeDeviceWorktrees    POST  /v1/machines/:machineId/worktrees/wipe                 WipeWorkingTreesRequest → WipeWorkingTreesAnswer (scope device)
 *   getWorktreeInputs      GET   /v1/code/projects/:projectId/worktree-inputs           → WorktreeInputs
 *   updateWorktreeInputs   PATCH /v1/code/projects/:projectId/worktree-inputs           UpdateWorktreeInputsRequest → WorktreeInputs
 *   getDeviceInputSources  GET   /v1/machines/:machineId/worktree-input-sources         → DeviceInputSources
 *   setDeviceInputSource   PUT   /v1/machines/:machineId/worktree-input-sources/:projectId  SetDeviceInputSourceRequest → DeviceInputSources
 *
 * Who may: reading needs the project's `read` (a device's list shows only trees of projects the caller can read);
 * creating, syncing, pushing and wiping need the project's `write`; a device-wide wipe is its owner's or a server
 * admin's, and only touches trees of projects the caller may write (the rest are answered `forbidden`).
 */
import type { Id, IsoTimestamp } from './common.ts';

/** The device id the per-device routes take for the hub itself (`/v1/machines/hub/worktrees`): the hub is a device (D3), not a machine row. */
export const HUB_DEVICE_ID = 'hub';

/** What a tree is for: who made it, so the panel can say it and a lane's cleanup only takes its own. */
export const WORKING_TREE_PURPOSES = ['lane', 'task', 'best_of_n', 'crew', 'snapshot', 'manual', 'transfer'] as const;
export type WorkingTreePurpose = (typeof WORKING_TREE_PURPOSES)[number];

/**
 * Where a tree is in its life:
 *  - `active`: there (the device's last report had it, or it is the hub's and its folder exists);
 *  - `missing`: registered, but its device's last complete report did not have it (deleted by hand, a reinstalled
 *    machine); still listed, and a wipe of it only closes the record;
 *  - `wipe_queued`: a wipe is waiting for its device to connect (durable: it survives a restart of either side);
 *  - `wiping`: the wipe was sent and has not answered yet;
 *  - `wiped`: gone (the row stays for the audit; lists leave it out);
 *  - `failed`: the last wipe failed (`wipeError` says why); the tree is still there and can be wiped again.
 */
export const WORKING_TREE_STATUSES = ['active', 'missing', 'wipe_queued', 'wiping', 'wiped', 'failed'] as const;
export type WorkingTreeStatus = (typeof WORKING_TREE_STATUSES)[number];

/**
 * Where its folder is: `hub` under WORKTREES_ROOT (D2), `hub_legacy` under the project's own data folder
 * (`<project>/<data folder>/worktrees`, made before D2: listed and wipeable, never created), `device` on a paired machine.
 */
export const WORKING_TREE_LOCATIONS = ['hub', 'hub_legacy', 'device'] as const;
export type WorkingTreeLocation = (typeof WORKING_TREE_LOCATIONS)[number];

/** Who a tree serves (D5's owner refs): the lane or the session that holds it; both null for a manual or transfer tree. */
export interface WorkingTreeOwner {
  readonly laneId: Id | null;
  readonly sessionId: Id | null;
}

/** The project's declared local inputs (D7) as this tree's device provided them. */
export interface WorkingTreeInputsState {
  /** Inputs linked (or copied) into the tree, as declared (`RawAssets`, `games/**\/disc`). */
  readonly linked: readonly string[];
  /** Declared inputs the device could not provide: no source folder set there, or the path is not in it. Never fatal. */
  readonly missing: readonly string[];
}

/** One registered working tree (D5). Counts are null while unknown (a device that never reported it yet). */
export interface WorkingTree {
  readonly id: Id;
  readonly projectId: Id;
  /** The device: a paired machine's id, or null for the hub. */
  readonly machineId: Id | null;
  /** The device's name as the fleet shows it (the hub's own name for the hub). */
  readonly deviceName: string;
  /** The device is connected now (always true for the hub). */
  readonly deviceOnline: boolean;
  readonly location: WorkingTreeLocation;
  /** The folder on its device (absolute there; shown, never acted on by path: a device wipes only what it made). */
  readonly path: string;
  /** The branch checked out in it. */
  readonly branch: string;
  /** The canonical commit it was made from. */
  readonly baseCommit: string;
  /** The canonical commit last brought into it (create, then each sync); null when unknown. */
  readonly syncedCommit: string | null;
  /** Its branch's commit at the last report. */
  readonly headCommit: string | null;
  /** Uncommitted files (modified, staged and untracked, not ignored) at the last report. */
  readonly dirtyFiles: number | null;
  /** Commits on its branch the canonical repository does not have. */
  readonly ahead: number | null;
  /** Commits on the canonical branch it was made from that it does not have. */
  readonly behind: number | null;
  readonly purpose: WorkingTreePurpose;
  readonly owner: WorkingTreeOwner;
  readonly status: WorkingTreeStatus;
  /** When its device last reported it (the hub: when it was last looked at). */
  readonly lastSeenAt: IsoTimestamp | null;
  readonly createdAt: IsoTimestamp;
  readonly wipedAt: IsoTimestamp | null;
  /** Why the last wipe failed (status `failed`), or why a queued one could not run; never a secret or a file's text. */
  readonly wipeError: string | null;
  /** The local inputs as provided on its device; null when the project declares none. */
  readonly inputs: WorkingTreeInputsState | null;
  /** The caller may sync, push and wipe it (the project's `write`). */
  readonly canChange: boolean;
}

/**
 * Whether a tree holds work a wipe would lose: uncommitted files, or commits the canonical repository does not have.
 * Unknown counts count as work (a tree is never wiped silently on a guess).
 */
export const treeHoldsWork = (tree: Pick<WorkingTree, 'dirtyFiles' | 'ahead'>): boolean =>
  tree.dirtyFiles === null || tree.ahead === null || tree.dirtyFiles > 0 || tree.ahead > 0;

/** The canonical repository a project's trees come from (D1): never a working tree, never wipeable here. */
export interface CanonicalRepo {
  /** Its folder under PROJECTS_ROOT (on the hub). */
  readonly path: string;
  /** Its main branch. */
  readonly branch: string;
  /** The main branch's commit now; null for a repository with no commit yet. */
  readonly head: string | null;
}

/** What GET /v1/code/projects/:projectId/worktrees answers: every tree of the project not `wiped`, newest first. */
export interface ProjectWorktrees {
  readonly projectId: Id;
  readonly canonical: CanonicalRepo;
  readonly trees: readonly WorkingTree[];
  /** The caller may create trees and wipe them (the project's `write`). */
  readonly canChange: boolean;
}

/** What GET /v1/machines/:machineId/worktrees answers: the device's trees the caller may see, not `wiped`. */
export interface DeviceWorktrees {
  /** The machine's id, or HUB_DEVICE_ID. */
  readonly machineId: Id;
  readonly name: string;
  readonly online: boolean;
  readonly trees: readonly WorkingTree[];
  /** Device operations waiting for it to connect (queued wipes). */
  readonly queued: number;
  /** Trees on it of projects the caller cannot read (counted, never named). */
  readonly hidden: number;
  /** The caller may wipe all of its trees (its owner or a server admin). */
  readonly canWipeAll: boolean;
}

/** How a new tree gets the project's local inputs (D7): links to the device's source (default), copies, or none. */
export const WORKTREE_INPUT_MODES = ['link', 'copy', 'none'] as const;
export type WorktreeInputMode = (typeof WORKTREE_INPUT_MODES)[number];

/**
 * POST /v1/code/projects/:projectId/worktrees: a tree a person asks for (lanes, tasks and the other purposes make
 * theirs through their own services, into the same registry). Its device must be connected (a create is never queued).
 */
export interface CreateWorkingTreeRequest {
  /** The device: a machine's id, or null for the hub. */
  readonly machineId: Id | null;
  /** The branch to work on: made from `base` when it does not exist yet. Never the canonical repo's main branch. */
  readonly branch: string;
  /** The canonical branch or commit it starts from (default: the main branch). */
  readonly base?: string;
  /** Default `manual`. */
  readonly purpose?: 'manual' | 'transfer';
  /** Default `link`. */
  readonly inputs?: WorktreeInputMode;
}

/** POST …/worktrees/:treeId/sync: bring the canonical branch's new commits into the tree (an incremental bundle from its `syncedCommit`, D4). */
export interface SyncWorkingTreeRequest {
  /**
   * Also move the tree's branch to the new commits when it can fast-forward (no uncommitted files, no commits of its
   * own). Default true; false only fetches them (under `refs/cuck/canonical/<branch>` in the tree).
   */
  readonly fastForward?: boolean;
}

/** Why a sync fetched but did not move the tree's branch. */
export type SyncHoldReason = 'dirty' | 'diverged' | 'up_to_date' | 'not_asked';

export interface SyncWorkingTreeResult {
  readonly tree: WorkingTree;
  /** Commits brought in. */
  readonly fetched: number;
  readonly fastForwarded: boolean;
  /** Null when it fast-forwarded. */
  readonly held: SyncHoldReason | null;
}

/**
 * POST …/worktrees/:treeId/push: bring the tree's branch back into the canonical repository through the collect
 * rules (server/features/git/collect.ts: only adds commits, Conventional Commits, the secret scan, a compare-and-swap);
 * a refused collect is an error answer and leaves the canonical branch as it was.
 */
export interface PushWorkingTreeRequest {
  /**
   * Commit the tree's uncommitted files first, on a new branch `wipBranchFor(device, branch)` with the subject
   * WIP_COMMIT_SUBJECT, and collect that branch instead. Default false (uncommitted files stay where they are).
   */
  readonly wip?: boolean;
}

export interface PushWorkingTreeResult {
  readonly tree: WorkingTree;
  /** The canonical branch that moved (the tree's branch, or the wip branch). */
  readonly branch: string;
  /** Its commit after the collect. */
  readonly head: string;
  /** Commits the collect added (0: nothing past what the canonical repo had). */
  readonly commits: number;
}

/** What a wipe does with a tree that holds work (`treeHoldsWork`). */
export const WIPE_MODES = ['save', 'discard'] as const;
export type WipeMode = (typeof WIPE_MODES)[number];

/** What one wipe call covers: one tree, every tree on a device, or every tree of a project (the canonical repo never). */
export const WIPE_SCOPES = ['tree', 'device', 'project'] as const;
export type WipeScope = (typeof WIPE_SCOPES)[number];

/** The body of the three wipe routes (the route says the scope). */
export interface WipeWorkingTreesRequest {
  /**
   * For a tree that holds work: `save` commits its uncommitted files as `wipBranchFor(device, branch)` and collects
   * that branch (and the tree's own commits) into the canonical repository, then wipes; `discard` wipes it as it is.
   * Absent: such a tree is left alone and answered `needs_choice`. A clean tree is wiped either way.
   */
  readonly mode?: WipeMode;
}

/** What happened to one tree: wiped now, queued for its offline device, waiting for the person's choice, or refused. */
export type WipeTreeOutcome = 'wiped' | 'queued' | 'needs_choice' | 'refused';

/**
 * Why a tree was not wiped: it is the canonical repo, already wiped or being wiped, the device's folder is not one Cuck
 * Code made (its git config has no matching `cuck.tree`), it changed since the hub's last look (new commits or files:
 * look again), the caller may not, or the device answered an error (`error`).
 */
export type WipeRefusal =
  'canonical' | 'already_wiped' | 'wiping' | 'not_cuck_tree' | 'changed' | 'forbidden' | 'failed';

export interface WipeTreeAnswer {
  readonly treeId: Id;
  readonly outcome: WipeTreeOutcome;
  readonly refusal: WipeRefusal | null;
  /** At the time of the call (what `needs_choice` shows the person). */
  readonly dirtyFiles: number | null;
  readonly ahead: number | null;
  /** `save`: the canonical branch the work was collected to; null otherwise. */
  readonly savedTo: string | null;
  /** The device's or collect's message for `failed`; null otherwise. */
  readonly error: string | null;
}

export interface WipeWorkingTreesAnswer {
  readonly scope: WipeScope;
  readonly mode: WipeMode | null;
  /** One answer per tree the scope covered (trees already `wiped` are not listed). */
  readonly results: readonly WipeTreeAnswer[];
  /** Those trees' rows after the call. */
  readonly trees: readonly WorkingTree[];
}

/** At most this many local input paths per project. */
export const MAX_WORKTREE_INPUTS = 64;
export const MAX_WORKTREE_INPUT_CHARS = 400;

/**
 * A local input path as a project declares it: relative to the repository's root, forward slashes, globs allowed
 * (`*`, `?`, `**`), spaces allowed; never absolute, never `..`, never inside `.git`.
 */
export function isWorktreeInputPath(value: string): boolean {
  if (value === '' || value.length > MAX_WORKTREE_INPUT_CHARS || value.includes('\0') || value.includes('\\'))
    return false;
  if (value.startsWith('/') || /^[A-Za-z]:/.test(value)) return false;
  const parts = value.split('/');
  return parts.every((part) => part !== '' && part !== '.' && part !== '..') && parts[0] !== '.git';
}

/** What GET/PATCH …/worktree-inputs answers: the project's declared local inputs (D7). */
export interface WorktreeInputs {
  readonly projectId: Id;
  readonly paths: readonly string[];
  /** The caller may change them (the project's `write`). */
  readonly canChange: boolean;
}

/** PATCH …/worktree-inputs: the whole list (a replace), each `isWorktreeInputPath`, at most MAX_WORKTREE_INPUTS. */
export interface UpdateWorktreeInputsRequest {
  readonly paths: readonly string[];
}

/**
 * A built-in worker's local-input source for one project, KEPT BY THE SERVER (hub-linked workers, 2026-11-21).
 * A built-in worker runs inside the AutoHUB agent and has no CLI, so it cannot keep a source of its own the way a CLI
 * device does (`{command} tree inputs set`); the person sets it here instead and the server sends it with each
 * `tree.create` for that device and project (packages/tool-host/src/protocol/worker-trees.ts ›
 * TreeCreateMessage.source). Folders are absolute ON THE DEVICE (its platform's spelling). The server refuses a
 * folder `inputSourceRefusal` refuses for the device's platform (packages/tool-host/src/protocol/input-sources.ts:
 * system, credential, keyring and browser-profile folders, a root); the device checks again with its own data folders
 * and real paths. The folders are shown only to whoever may change them (the machine's manager with the project's
 * `write`); a reader of the project learns only that a source is set.
 */
export interface DeviceInputSource {
  readonly projectId: Id;
  /** One folder holding the inputs at their declared places; null: none. */
  readonly root: string | null;
  /** Declared input path (`isWorktreeInputPath`, one the project declares) → its own folder on the device. */
  readonly paths: Readonly<Record<string, string>>;
  /**
   * Recorded intent: the device only READS a source (links or copies from it into a tree; nothing it runs is asked to
   * write back). Always true; recorded so the panel can say so and a later write mode is a visible change.
   */
  readonly readOnly: true;
  readonly updatedAt: IsoTimestamp;
  readonly updatedBy: Id | null;
}

/**
 * GET/PUT /v1/machines/:machineId/worktree-input-sources: one device's server-kept sources. Who may: read, anyone who
 * sees the machine (sources of projects they cannot read are left out); set, the machine's manager (owner or a server
 * admin) with the project's `write`. Refusals of the PUT:
 *  - `not_found`   no such machine or project, or one the caller may not see;
 *  - `conflict`    the machine is not a built-in worker (`settable` false: a CLI device keeps its own sources);
 *  - `validation`  a folder `inputSourceRefusal` refuses for the device's platform (its message names the rule), a key
 *                  that is not one of the project's declared inputs, more than MAX_WORKTREE_INPUTS keys.
 */
export interface DeviceInputSources {
  readonly machineId: Id;
  /** The machine takes sources from the server: a built-in worker (`MachineEntry.pairedVia` `hub`). */
  readonly settable: boolean;
  /** The caller may set them (the machine's manager); per project, the project's `write` is checked at the PUT. */
  readonly canChange: boolean;
  readonly sources: readonly DeviceInputSource[];
}

/** PUT …/worktree-input-sources/:projectId: the project's whole source on that device (a replace); `root: null` and `paths: {}` clears it. */
export interface SetDeviceInputSourceRequest {
  readonly root: string | null;
  readonly paths: Readonly<Record<string, string>>;
}

/** The folder name a branch's tree gets under `<WORKTREES_ROOT>/<projectId>/` (D2): `/` becomes `_`. */
export const worktreeFolderName = (branch: string): string => branch.replaceAll('/', '_');

/** The subject of the commit `save` and `wip` make of a tree's uncommitted files (a Conventional Commit, so collect lets it in). */
export const WIP_COMMIT_SUBJECT = 'chore(wip): save uncommitted work from a working tree';

/**
 * The branch `save` and `wip` put a tree's uncommitted work on: `wip/<device>/<branch>`, the device's name lower-cased
 * with anything but letters, digits and `-` as `-` (`wip/studio-pc/feat/x`).
 */
export function wipBranchFor(device: string, branch: string): string {
  const slug =
    device
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .replace(/-{2,}/g, '-') || 'device';
  return `wip/${slug}/${branch}`;
}

/** How many names a save tries before it gives up (`wipBranchCandidates`). */
export const WIP_BRANCH_TRIES = 20;

/**
 * The names a save tries, in order: `wipBranchFor(device, branch)`, then `wip/<device>-2/<branch>`, `-3`, … A wip
 * branch is never cleared (it holds the saved work), so a second save of the same branch from the same device takes
 * the next free name instead of failing. The device part varies, never the end: a device pushes a wip branch only
 * when it ends with `/<its branch>`.
 */
export function wipBranchCandidates(device: string, branch: string): readonly string[] {
  const first = wipBranchFor(device, branch);
  const slug = first.slice('wip/'.length, first.length - branch.length - 1);
  return [first, ...Array.from({ length: WIP_BRANCH_TRIES - 1 }, (_, n) => `wip/${slug}-${String(n + 2)}/${branch}`)];
}
