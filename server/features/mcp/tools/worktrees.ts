/**
 * Working-tree tools on this app's own MCP server (devices D8): `list_worktrees` (a read), `create_worktree` (a write
 * under `code.machines`: a hub tree under WORKTREES_ROOT, on local disk, instead of a `git worktree add` inside the
 * project folder; 2026-12-02) and `wipe_worktree` (a write under the `code.machines` scope that asks the person
 * first: inside the client when it can, else an approval in the app). All three run the operations the app's routes
 * run (../../machines/worktrees-tool-port.ts) as the person, so the canonical repository can never be wiped, a tree
 * holding work answers `needs_choice` without a mode, and an offline device's wipe is queued.
 */
import * as z from 'zod';
import { isUuid } from '../../../core/ids.ts';
import { HttpError, notFound } from '../../../core/errors.ts';
import { CREATE_WORKTREE_DESCRIPTION } from '../../../../packages/agent-runtime/src/tools/worktrees/index.ts';
import {
  deviceTreesView,
  hubTreeRequest,
  projectTreesView,
  treeView,
  worktreeOperations,
} from '../../machines/worktrees-tool-port.ts';
import type { Principal } from '../../../core/auth/principal.ts';
import type { McpTool, ToolContext } from '../registry.ts';
import { placeOf } from './projects.ts';

/**
 * The person the call acts as. Only the principal is taken from `ctx.as`: the tree operations open their own queries
 * on the app's handle while they wait for git and the device, which a transaction held around them would block
 * (SQLite has one connection), exactly like the trees' routes run in the system scope.
 */
const principalOf = (ctx: ToolContext, orgId: string | null): Promise<Principal> =>
  ctx.as(orgId, (_db, principal) => Promise.resolve(principal));

const uuid = z.string().refine(isUuid, 'not an id');

const listArg = z.object({
  projectId: uuid.optional().describe('A project’s trees (default: the project this run works in).'),
  machineId: z
    .string()
    .min(3)
    .max(64)
    .optional()
    .describe('A device’s trees instead: a machine id, or "hub" for the server itself.'),
});

export const listWorktreesTool: McpTool<typeof listArg> = {
  name: 'list_worktrees',
  title: 'List working trees',
  description:
    'Working trees of a project (or of one device with machineId, "hub" for the server): device, folder, branch, commits ahead of and behind the canonical branch, uncommitted files, status, last seen, missing local inputs, and holdsWork (a wipe then needs the person to choose save or discard). The project’s canonical repository is named apart: it is not a working tree and can never be wiped.',
  input: listArg,
  kind: 'read',
  async run(ctx, args) {
    const operations = worktreeOperations(ctx.services);
    if (args.machineId !== undefined) {
      const machineId = args.machineId;
      return deviceTreesView(await operations.listDevice(await principalOf(ctx, null), machineId));
    }
    const projectId = args.projectId ?? ctx.projectId;
    if (projectId === undefined) throw notFound('The project');
    const place = await placeOf(ctx, projectId);
    return projectTreesView(await operations.listProject(await principalOf(ctx, place.org_id), place.id));
  },
};

const wipeArg = z.object({
  projectId: uuid,
  treeId: uuid.describe('The tree’s id from list_worktrees. The canonical repository has none: it cannot be wiped.'),
  mode: z
    .enum(['save', 'discard'])
    .optional()
    .describe(
      'Only for a tree that holds work: save its work to the canonical repository first, or discard it. Ask the person.',
    ),
  approvalId: uuid.optional().describe('The approval this call was given, to run it once approved.'),
});

export const wipeWorktreeTool: McpTool<typeof wipeArg> = {
  name: 'wipe_worktree',
  title: 'Wipe a working tree',
  description:
    'Deletes one working tree’s folder on its device (never the canonical repository). The person is asked first: inside your client when it supports it, otherwise the call answers an approvalId, and calling again with it runs the wipe once the person approved it in the app. A tree holding work is not wiped without mode ("save" or "discard"): the answer says needs_choice. A tree on an offline device is queued until it connects.',
  input: wipeArg,
  kind: 'write',
  scope: 'code.machines',
  approval: 'required',
  approvalCard: (args) => ({
    title:
      args.mode === 'save'
        ? 'Save a working tree’s work, then wipe it'
        : args.mode === 'discard'
          ? 'Wipe a working tree, discarding its work'
          : 'Wipe a working tree',
    risk: args.mode === 'discard' ? 'high' : 'medium',
    preview: {
      kind: 'key_value',
      data: { project: args.projectId, tree: args.treeId, mode: args.mode ?? 'clean only' },
    },
  }),
  orgOf: async (ctx, args) => (await placeOf(ctx, args.projectId)).org_id,
  async run(ctx, args) {
    const operations = worktreeOperations(ctx.services);
    const place = await placeOf(ctx, args.projectId);
    return operations.wipeTree(
      await principalOf(ctx, place.org_id),
      place.id,
      args.treeId,
      args.mode === undefined ? {} : { mode: args.mode },
    );
  },
};

const createArg = z.object({
  projectId: uuid.optional().describe('Its project (default: the project this run works in).'),
  branch: z
    .string()
    .min(1)
    .max(200)
    .describe('The branch to work on, e.g. "agent/fix-login": made from base when new. Never the main branch.'),
  base: z
    .string()
    .min(1)
    .max(200)
    .optional()
    .describe('The canonical branch or commit a new branch starts from (default: the main branch).'),
});

export const createWorktreeTool: McpTool<typeof createArg> = {
  name: 'create_worktree',
  title: 'Make a working tree',
  description: CREATE_WORKTREE_DESCRIPTION,
  input: createArg,
  kind: 'write',
  scope: 'code.machines',
  orgOf: async (ctx, args) => {
    const projectId = args.projectId ?? ctx.projectId;
    return projectId === undefined ? null : (await placeOf(ctx, projectId)).org_id;
  },
  async run(ctx, args) {
    const operations = worktreeOperations(ctx.services);
    const create = operations.createTree?.bind(operations);
    if (create === undefined) throw new HttpError('unavailable', 'Working trees cannot be made here.');
    const projectId = args.projectId ?? ctx.projectId;
    if (projectId === undefined) throw notFound('The project');
    const place = await placeOf(ctx, projectId);
    return treeView(
      await create(await principalOf(ctx, place.org_id), place.id, hubTreeRequest(args.branch, args.base ?? null)),
    );
  },
};
