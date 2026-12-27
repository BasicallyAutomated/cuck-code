/**
 * The contract's answers (src/api/contract/databases.ts) from the store's records: what the asker may do with each,
 * and a deployment's name and presence from the deploy desk's settings (../deploys/local.ts), never a copy of them.
 * This app's own deployment (the desk's `self` target) is no choice here: stopping it would stop this app.
 */
import type { DeployTargetChoice, LinkedDatabase, LinkedDeployment } from '../../../src/api/contract/index.ts';
import type { Principal } from '../../core/auth/principal.ts';
import type { AppServices } from '../../core/module.ts';
import { moduleRuns } from '../../core/running-modules.ts';
import { deploysOf } from '../deploys/local.ts';
import { mayManage } from './access.ts';
import type { DatabaseRecord, DeploymentRecord } from './repo.ts';

export interface DeskTarget {
  readonly id: string;
  readonly name: string;
}

/** Where the desk's targets are read (a proof plants its own). */
export const deskSeams: { targets: ((services: AppServices) => readonly DeskTarget[]) | null } = { targets: null };

/** The deploy desk's targets this app may ask for (none while the deploys module does not run). */
export function deskTargets(services: AppServices): readonly DeskTarget[] {
  if (deskSeams.targets !== null) return deskSeams.targets(services);
  if (!moduleRuns(services, 'deploys')) return [];
  return deploysOf(services).settings().targets;
}

/** Where a database lives (its file, machine, folder and credential's name) is said to its managers only (finding 9). */
export function databaseView(principal: Principal, record: DatabaseRecord): LinkedDatabase {
  const canManage = mayManage(principal, record.orgId);
  return {
    id: record.id,
    name: record.name,
    engine: record.engine,
    filePath: canManage ? record.filePath : null,
    machineId: canManage ? record.machineId : null,
    machineFolder: canManage ? record.machineFolder : null,
    credentialName: canManage ? record.credentialName : null,
    notes: record.notes,
    projectIds: record.projectIds,
    canManage,
    createdAt: record.createdAt.toISOString(),
    updatedAt: record.updatedAt.toISOString(),
  };
}

export function deploymentView(
  principal: Principal,
  record: DeploymentRecord,
  targets: readonly DeskTarget[],
): LinkedDeployment {
  const target = targets.find((each) => each.id === record.targetId);
  return {
    id: record.id,
    targetId: record.targetId,
    name: target?.name ?? record.targetId,
    url: record.url,
    notes: record.notes,
    projectIds: record.projectIds,
    onDesk: target !== undefined,
    canManage: mayManage(principal, record.orgId),
    createdAt: record.createdAt.toISOString(),
    updatedAt: record.updatedAt.toISOString(),
  };
}

export function targetChoices(
  targets: readonly DeskTarget[],
  listed: readonly DeploymentRecord[],
): readonly DeployTargetChoice[] {
  const taken = new Set(listed.map((each) => each.targetId));
  return targets.map((each) => ({ id: each.id, name: each.name, linked: taken.has(each.id) }));
}
