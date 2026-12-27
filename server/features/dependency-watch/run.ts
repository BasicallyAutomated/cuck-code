/**
 * One dependency watch of a project (A5.12), as its person: the lockfile in the project's folder, the feeds
 * (./state.ts), the upgrade branch as a lane (./branches.ts), the definition of done on it (./verifier.ts), and the
 * result kept: an `offered` row (and a notification to the person) for a branch that passed, a `held` row with the
 * reason for one that did not. Sets already offered or held are never opened again (`seen`, from those rows).
 */
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { Principal } from '../../core/auth/principal.ts';
import { withTenant } from '../../core/db/tenancy.ts';
import type { AppServices } from '../../core/module.ts';
import { openForCode } from '../code/workspace.ts';
import { laneUpgradeBranches, LOCKFILES, type UpgradeTree } from './branches.ts';
import { dependencyWatchDb } from './repo.ts';
import { dependencyWatchOf } from './state.ts';
import { upgradeVerifier } from './verifier.ts';
import { planKey, runWatch, type Offer, type WatchResult } from './watch.ts';

export async function runWatchFor(
  services: AppServices,
  principal: Principal,
  projectId: string,
  signal: AbortSignal,
): Promise<WatchResult> {
  const scope = { userId: principal.userId, orgId: principal.org?.id ?? null };
  const project = await withTenant(services.db, scope, (db) => openForCode(db, services, principal, projectId, 'work'));
  const db = dependencyWatchDb(services.db);
  const keys = await db
    .selectFrom('code_dependency_offers')
    .select(['plan_key'])
    .where('project_id', '=', project.id)
    .where('user_id', '=', principal.userId)
    .execute();
  const config = dependencyWatchOf(services);
  const trees = new Map<string, UpgradeTree>();
  const keep = async (row: {
    readonly branch: string;
    readonly state: 'offered' | 'held';
    readonly result: WatchResult['planned'];
    readonly message: string | null;
    readonly definitionVersion: number | null;
  }): Promise<void> => {
    const id = randomUUID();
    await services.db.transaction().execute(async (trx) => {
      await dependencyWatchDb(trx)
        .insertInto('code_dependency_offers')
        .values({
          id,
          user_id: principal.userId,
          project_id: project.id,
          plan_key: planKey(project.id, row.result),
          branch: row.branch,
          state: row.state,
          changes: JSON.stringify(row.result),
          message: row.message,
          definition_version: row.definitionVersion,
          created_at: services.now(),
        })
        .execute();
      if (row.state === 'offered') {
        await services.hooks.notify(trx, {
          userId: principal.userId,
          orgId: principal.org?.id ?? null,
          kind: 'system',
          title: 'Dependency upgrade ready',
          body: `${row.branch}: ${row.result.map((c) => `${c.name} ${c.from} → ${c.to}`).join(', ')}`.slice(0, 500),
          subject: { kind: 'dependency_offer', id, parentId: project.id },
        });
      }
    });
  };
  const result = await runWatch(
    {
      async lockfile() {
        for (const name of LOCKFILES) {
          try {
            return { path: name, text: await readFile(path.join(project.dir, name), 'utf8') };
          } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
          }
        }
        return null;
      },
      advisories: config.advisories,
      releases: config.releases,
      branches: laneUpgradeBranches(services, project, trees),
      verifier: upgradeVerifier(services, project, (branch) => trees.get(branch)),
      offer: (offer: Offer) =>
        keep({
          branch: offer.branch,
          state: 'offered',
          result: offer.changes,
          message: null,
          definitionVersion: offer.definitionVersion,
        }),
      seen: new Set(keys.map((row) => row.plan_key)),
      signal,
      ...(config.decide === undefined ? {} : { decide: config.decide }),
    },
    project.id,
  );
  for (const held of result.held) {
    await keep({
      branch: held.branch,
      state: 'held',
      result: result.planned,
      message: held.message,
      definitionVersion: null,
    });
  }
  return result;
}
