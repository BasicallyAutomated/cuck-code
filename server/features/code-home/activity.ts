/**
 * What each project card says at a glance (src/api/contract/code-home.ts › CodeProjectActivity), from the person's
 * own top-level session ROWS only: two grouped counts and the few sessions whose turn runs now. Never a message or a
 * turn (some chats carry hundreds of megabytes of transcript). Running or waiting is decided as a session's own read
 * decides it (../sessions/view.ts › codeSessionOf): a running turn with a card or an edit waiting on the person is
 * waiting, never running.
 */
import type { Kysely } from 'kysely';
import type { CodeProjectActivity, CodeProjectActivityList } from '../../../src/api/contract/index.ts';
import type { Principal } from '../../core/auth/principal.ts';
import type { CoreTables } from '../../core/db/database.ts';
import type { AppServices } from '../../core/module.ts';
import { ownerOf, waitsOnPerson } from '../sessions/service.ts';
import { sessionsDb } from '../sessions/store.ts';
import { iso, visibleProjectIds } from './groups.ts';

export async function listActivity(
  db: Kysely<CoreTables>,
  services: AppServices,
  principal: Principal,
): Promise<CodeProjectActivityList> {
  const owner = ownerOf(principal);
  const s = sessionsDb(db);
  const mine = s.selectFrom('agent_sessions').where('user_id', '=', owner.userId).where('parent_id', 'is', null);
  const totals = await mine
    .select((eb) => ['project_id', eb.fn.max('updated_at').as('last'), eb.fn.countAll<number | bigint>().as('all')])
    .groupBy('project_id')
    .execute();
  if (totals.length === 0) return { projects: [] };
  const open = await mine
    .select((eb) => ['project_id', eb.fn.countAll<number | bigint>().as('open')])
    .where('status', '<>', 'closed')
    .groupBy('project_id')
    .execute();
  const live = await mine
    .select(['id', 'project_id', 'status'])
    .where('status', 'in', ['running', 'waiting', 'parked'])
    .execute();
  const seen = await visibleProjectIds(
    db,
    principal,
    totals.map((row) => row.project_id),
  );
  const openOf = new Map(open.map((row) => [row.project_id, Number(row.open)]));
  const projects = totals.flatMap((row): CodeProjectActivity[] => {
    if (!seen.has(row.project_id)) return [];
    let running = 0;
    let waiting = 0;
    for (const one of live) {
      if (one.project_id !== row.project_id) continue;
      if (one.status === 'waiting' || waitsOnPerson(services, one.id)) waiting += 1;
      else running += 1;
    }
    return [
      {
        projectId: row.project_id,
        // A group always has a newest change (the aggregate is never null for a project listed here).
        lastActivityAt: iso(row.last),
        sessions: openOf.get(row.project_id) ?? 0,
        running,
        waiting,
      },
    ];
  });
  return { projects };
}
