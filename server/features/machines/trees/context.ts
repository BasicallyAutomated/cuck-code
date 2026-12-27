/**
 * What the working-tree services share (./service.ts, ./devices.ts, ./wipe.ts): the registry's tables, the machines
 * and their links, the transfer routes, and how a project and its git service are opened in the system scope (an
 * inventory and a queued wipe run with nobody's request).
 */
import type { WorkingTreeInputsState, WorktreeInputMode } from '../../../../src/api/contract/index.ts';
import type { TreeInputSourceOrder } from '../../../../packages/tool-host/src/protocol/worker-trees.ts';
import { HttpError } from '../../../core/errors.ts';
import type { OpenProject } from '../../code/workspace.ts';
import { GitServiceError } from '../../git/errors.ts';
import type { CuckGitService } from '../../git/service.ts';
import type { MachinesService } from '../service.ts';
import type { MachineSync } from '../sync.ts';
import { TransferRefused } from '../sync.ts';
import type { TreesDb } from './registry.ts';

export interface TreesContext {
  readonly db: TreesDb;
  readonly machines: MachinesService;
  readonly sync: MachineSync;
  readonly now: () => Date;
  readonly worktreesRoot: string;
  /** The project data folder (where trees lived before D2). */
  readonly dataFolder: string;
  /** The hub's own name as a device. */
  readonly hubName: string;
  /** A project as the system opens it (an inventory, a queued wipe: no request). */
  readonly project: (projectId: string) => Promise<OpenProject>;
  /** The project's git service (with the registry's hook). */
  readonly git: (project: OpenProject) => Promise<CuckGitService>;
  /** The project's lane records' hub trees: folder → lane id. */
  readonly laneTrees: (projectId: string) => Promise<ReadonlyMap<string, string>>;
  /** The project's declared local inputs (D7, ../worktree-inputs.ts), [] when none. */
  readonly inputsOf: (projectId: string) => Promise<readonly string[]>;
  /**
   * The local-input source the server keeps for a BUILT-IN worker and a project (../input-sources.ts), sent with its
   * `tree.create`; null for any other device (its own setting decides) or when none is set. Absent: none is ever sent.
   */
  readonly sourceOf?: (machineId: string, projectId: string) => Promise<TreeInputSourceOrder | null>;
  /** Links a NEW hub tree's declared inputs from the hub's own source (D7); null when the project declares none. */
  readonly linkHubInputs: (
    projectId: string,
    treeDir: string,
    mode: WorktreeInputMode,
  ) => Promise<WorkingTreeInputsState | null>;
  readonly log: { warn(details: object, message: string): void };
}

/** A device as the trees show it. */
export interface Device {
  readonly id: string | null;
  readonly name: string;
  readonly online: boolean;
  readonly ownerId: string | null;
}

/** The device a row lives on (the hub for null). */
export async function deviceOf(ctx: TreesContext, machineId: string | null): Promise<Device> {
  if (machineId === null) return { id: null, name: ctx.hubName, online: true, ownerId: null };
  const row = await ctx.db
    .selectFrom('machines')
    .select(['id', 'name', 'owner_id', 'revoked_at'])
    .where('id', '=', machineId)
    .executeTakeFirst();
  if (row === undefined) return { id: machineId, name: machineId, online: false, ownerId: null };
  return {
    id: row.id,
    name: row.name,
    online: row.revoked_at === null && ctx.machines.isConnected(row.id),
    ownerId: row.owner_id,
  };
}

/** A git or transfer refusal as the API answers it (the canonical branch is unchanged either way). */
export function asHttp(error: unknown): never {
  if (error instanceof HttpError) throw error;
  if (error instanceof GitServiceError) {
    const code =
      error.code === 'stale' || error.code === 'conflict' || error.code === 'protected_branch'
        ? 'conflict'
        : error.code === 'not_a_worktree'
          ? 'not_found'
          : 'validation';
    throw new HttpError(code, error.message);
  }
  if (error instanceof TransferRefused) throw new HttpError('conflict', error.message);
  throw error;
}
