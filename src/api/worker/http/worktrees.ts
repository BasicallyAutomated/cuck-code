/**
 * Working trees on devices (../../contract/worktrees.ts): the zod schemas of the machines API's worktree routes, field
 * for field. tests/unit/features/machines/schemas.test.ts proves each infers exactly its contract type.
 */
import * as z from 'zod';
import {
  isWorktreeInputPath,
  MAX_WORKTREE_INPUTS,
  WIPE_MODES,
  WIPE_SCOPES,
  WORKING_TREE_LOCATIONS,
  WORKING_TREE_PURPOSES,
  WORKING_TREE_STATUSES,
  WORKTREE_INPUT_MODES,
} from '../../contract/worktrees.ts';
import { INPUT_SOURCE_MAX_CHARS } from '../../../../packages/tool-host/src/protocol/input-sources.ts';
import { count, id, timestamp } from '../schemas.ts';

const named = z.string().min(1).max(4096);
const commit = z.string().regex(/^[0-9a-f]{40}([0-9a-f]{24})?$/);
/** A branch or ref name as git allows it (checked again by git itself where it is used). */
const branch = z
  .string()
  .min(1)
  .max(250)
  .refine((value) => !value.startsWith('-') && !value.includes('..') && !/[\s~^:?*[\\]/.test(value));
const inputPath = z.string().refine(isWorktreeInputPath);

export const workingTreeSchema = z
  .object({
    id,
    projectId: id,
    machineId: id.nullable(),
    deviceName: named,
    deviceOnline: z.boolean(),
    location: z.enum(WORKING_TREE_LOCATIONS),
    path: named,
    branch: named,
    baseCommit: commit,
    syncedCommit: commit.nullable(),
    headCommit: commit.nullable(),
    dirtyFiles: count.nullable(),
    ahead: count.nullable(),
    behind: count.nullable(),
    purpose: z.enum(WORKING_TREE_PURPOSES),
    owner: z.object({ laneId: id.nullable(), sessionId: id.nullable() }).readonly(),
    status: z.enum(WORKING_TREE_STATUSES),
    lastSeenAt: timestamp.nullable(),
    createdAt: timestamp,
    wipedAt: timestamp.nullable(),
    wipeError: z.string().max(2000).nullable(),
    inputs: z
      .object({ linked: z.array(inputPath).readonly(), missing: z.array(inputPath).readonly() })
      .readonly()
      .nullable(),
    canChange: z.boolean(),
  })
  .readonly();

export const projectWorktreesSchema = z
  .object({
    projectId: id,
    canonical: z.object({ path: named, branch: named, head: commit.nullable() }).readonly(),
    trees: z.array(workingTreeSchema).readonly(),
    canChange: z.boolean(),
  })
  .readonly();

export const deviceWorktreesSchema = z
  .object({
    machineId: id,
    name: named,
    online: z.boolean(),
    trees: z.array(workingTreeSchema).readonly(),
    queued: count,
    hidden: count,
    canWipeAll: z.boolean(),
  })
  .readonly();

export const createWorkingTreeRequestSchema = z
  .object({
    machineId: id.nullable(),
    branch,
    base: branch.exactOptional(),
    purpose: z.enum(['manual', 'transfer']).exactOptional(),
    inputs: z.enum(WORKTREE_INPUT_MODES).exactOptional(),
  })
  .readonly();

export const syncWorkingTreeRequestSchema = z.object({ fastForward: z.boolean().exactOptional() }).readonly();

export const syncWorkingTreeResultSchema = z
  .object({
    tree: workingTreeSchema,
    fetched: count,
    fastForwarded: z.boolean(),
    held: z.enum(['dirty', 'diverged', 'up_to_date', 'not_asked']).nullable(),
  })
  .readonly();

export const pushWorkingTreeRequestSchema = z.object({ wip: z.boolean().exactOptional() }).readonly();

export const pushWorkingTreeResultSchema = z
  .object({ tree: workingTreeSchema, branch: named, head: commit, commits: count })
  .readonly();

export const wipeWorkingTreesRequestSchema = z.object({ mode: z.enum(WIPE_MODES).exactOptional() }).readonly();

export const wipeTreeAnswerSchema = z
  .object({
    treeId: id,
    outcome: z.enum(['wiped', 'queued', 'needs_choice', 'refused']),
    refusal: z
      .enum(['canonical', 'already_wiped', 'wiping', 'not_cuck_tree', 'changed', 'forbidden', 'failed'])
      .nullable(),
    dirtyFiles: count.nullable(),
    ahead: count.nullable(),
    savedTo: named.nullable(),
    error: z.string().max(2000).nullable(),
  })
  .readonly();

export const wipeWorkingTreesAnswerSchema = z
  .object({
    scope: z.enum(WIPE_SCOPES),
    mode: z.enum(WIPE_MODES).nullable(),
    results: z.array(wipeTreeAnswerSchema).readonly(),
    trees: z.array(workingTreeSchema).readonly(),
  })
  .readonly();

export const worktreeInputsSchema = z
  .object({ projectId: id, paths: z.array(inputPath).readonly(), canChange: z.boolean() })
  .readonly();

export const updateWorktreeInputsRequestSchema = z
  .object({ paths: z.array(inputPath).max(MAX_WORKTREE_INPUTS).readonly() })
  .readonly();

/**
 * A device folder as a person types it for a built-in worker (absolute on the device, its platform's spelling). Only
 * the shape is checked here; the deny-list needs the device's platform, so the route runs `inputSourceRefusal`
 * (packages/tool-host/src/protocol/input-sources.ts) against the machine's `os` and answers `validation`.
 */
const deviceFolder = z.string().min(1).max(INPUT_SOURCE_MAX_CHARS);
const sourcePaths = z
  .record(inputPath, deviceFolder)
  .refine((paths) => Object.keys(paths).length <= MAX_WORKTREE_INPUTS)
  .readonly();

export const deviceInputSourceSchema = z
  .object({
    projectId: id,
    root: deviceFolder.nullable(),
    paths: sourcePaths,
    readOnly: z.literal(true),
    updatedAt: timestamp,
    updatedBy: id.nullable(),
  })
  .readonly();

export const deviceInputSourcesSchema = z
  .object({
    machineId: id,
    settable: z.boolean(),
    canChange: z.boolean(),
    sources: z.array(deviceInputSourceSchema).readonly(),
  })
  .readonly();

export const setDeviceInputSourceRequestSchema = z
  .object({ root: deviceFolder.nullable(), paths: sourcePaths })
  .readonly();
