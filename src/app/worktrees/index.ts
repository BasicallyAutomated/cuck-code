/**
 * Working trees on devices in the app (devices D7, D8): the server state, the wipe flow (save-or-discard for a tree
 * holding work) and one tree's row, shared by the Code tab's Working trees panel and the fleet machine view. Its
 * copy is src/copy/en/worktrees.ts (loaded with both tabs).
 */
export {
  deviceWorktreesKey,
  projectWorktreesKey,
  useDeviceWorktrees,
  useProjectWorktrees,
  useUpdateWorktreeInputs,
  useWipeWorktrees,
  useWorktreeInputs,
  WORKTREES_QUERY_KEY,
  worktreeInputsKey,
  type WipeCall,
  type WipeTarget,
} from './queries.ts';
export { deviceLabel, isWipeable, useWipeFlow, type WipeFlow } from './use-wipe-flow.tsx';
export { TreeItem, type TreeItemProps } from './TreeItem.tsx';
export { WipeChoiceDialog, type WipeChoiceSubject } from './WipeChoiceDialog.tsx';
