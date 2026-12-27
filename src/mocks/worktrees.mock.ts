/**
 * Stub data for working trees on devices (src/api/contract/worktrees.ts), used by the machines API's worktree
 * variants (./machines.mock.ts). The populated project has its canonical repo on the share, a lane tree on the hub, a
 * manual tree on the workstation holding uncommitted work, and a tree on the offline laptop with a wipe queued.
 * Timestamps are fixed relative to MOCK_EPOCH_MS, so every run is reproducible.
 */
import type {
  DeviceInputSources,
  DeviceWorktrees,
  ProjectWorktrees,
  WipeWorkingTreesAnswer,
  WorkingTree,
  WorktreeInputs,
} from '../api/contract/index.ts';
import { MOCK_EPOCH_MS } from './chat.mock.ts';
import { SAMPLE_PROJECT_ID } from './code.mock.ts';

const MINUTE_MS = 60_000;
const at = (minutesAgo: number): string => new Date(MOCK_EPOCH_MS - minutesAgo * MINUTE_MS).toISOString();
const sha = (digit: string): string => digit.repeat(40);

export const TREE_HUB_LANE: WorkingTree = {
  id: 'tree-hub-lane',
  projectId: SAMPLE_PROJECT_ID,
  machineId: null,
  deviceName: 'hub',
  deviceOnline: true,
  location: 'hub',
  path: '/data/worktrees/proj-tiny-math/lane_add-rounding',
  branch: 'lane/add-rounding',
  baseCommit: sha('a'),
  syncedCommit: sha('a'),
  headCommit: sha('b'),
  dirtyFiles: 0,
  ahead: 2,
  behind: 0,
  purpose: 'lane',
  owner: { laneId: 'lane-add-rounding', sessionId: 'session-rounding' },
  status: 'active',
  lastSeenAt: at(1),
  createdAt: at(90),
  wipedAt: null,
  wipeError: null,
  inputs: null,
  canChange: true,
};

export const TREE_WORKSTATION: WorkingTree = {
  ...TREE_HUB_LANE,
  id: 'tree-workstation-manual',
  machineId: 'machine-workstation',
  deviceName: 'workstation',
  location: 'device',
  path: '/home/me/.cuck/worktrees/proj-tiny-math/feat_parser',
  branch: 'feat/parser',
  headCommit: sha('c'),
  dirtyFiles: 3,
  ahead: 1,
  purpose: 'manual',
  owner: { laneId: null, sessionId: null },
  lastSeenAt: at(4),
  createdAt: at(60 * 5),
  inputs: { linked: ['fixtures/large'], missing: [] },
};

export const TREE_LAPTOP: WorkingTree = {
  ...TREE_WORKSTATION,
  id: 'tree-laptop-old',
  machineId: 'machine-laptop',
  deviceName: 'laptop',
  deviceOnline: false,
  path: '/Users/me/.cuck/worktrees/proj-tiny-math/review_old-idea',
  branch: 'review/old-idea',
  headCommit: sha('a'),
  dirtyFiles: 0,
  ahead: 0,
  behind: 4,
  status: 'wipe_queued',
  lastSeenAt: at(60 * 26),
  createdAt: at(60 * 24 * 9),
  inputs: { linked: [], missing: ['fixtures/large'] },
};

export const PROJECT_WORKTREES: ProjectWorktrees = {
  projectId: SAMPLE_PROJECT_ID,
  canonical: { path: '/data/projects/person/user-mock-me/proj-tiny-math', branch: 'main', head: sha('a') },
  trees: [TREE_HUB_LANE, TREE_WORKSTATION, TREE_LAPTOP],
  canChange: true,
};

export const WORKSTATION_WORKTREES: DeviceWorktrees = {
  machineId: 'machine-workstation',
  name: 'workstation',
  online: true,
  trees: [TREE_WORKSTATION],
  queued: 0,
  hidden: 1,
  canWipeAll: true,
};

export const WORKTREE_INPUTS: WorktreeInputs = {
  projectId: SAMPLE_PROJECT_ID,
  paths: ['fixtures/large'],
  canChange: true,
};

/** A built-in worker (an AutoHUB agent paired through the hub) with one server-kept source: the discs on its NAS mount. */
export const DEVICE_INPUT_SOURCES: DeviceInputSources = {
  machineId: 'machine-render-node',
  settable: true,
  canChange: true,
  sources: [
    {
      projectId: SAMPLE_PROJECT_ID,
      root: null,
      paths: { 'fixtures/large': '/mnt/nas/fixtures/large' },
      readOnly: true,
      updatedAt: at(30),
      updatedBy: null,
    },
  ],
};

/** A wipe of the workstation's tree with no mode: it holds work, so the person is asked. */
export const WIPE_NEEDS_CHOICE: WipeWorkingTreesAnswer = {
  scope: 'tree',
  mode: null,
  results: [
    {
      treeId: TREE_WORKSTATION.id,
      outcome: 'needs_choice',
      refusal: null,
      dirtyFiles: 3,
      ahead: 1,
      savedTo: null,
      error: null,
    },
  ],
  trees: [TREE_WORKSTATION],
};
