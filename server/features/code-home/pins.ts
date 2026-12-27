/**
 * Pins of every kind (src/api/contract/code-home.ts › CodePin): a session (its pin is on the session,
 * ../sessions/pins.ts), a project or a folder. `listCodePins` lists them all, the newest pin first; a pin whose target
 * the person can no longer see (a deleted project, a project they left) is left out, never shown. A project's pin goes
 * with the project (a foreign key), a folder's with the folder (a column on it).
 */
import type { Kysely } from 'kysely';
import {
  CODE_PINS_MAX,
  type CodePin,
  type CodePinList,
  type CodePinState,
  type SetCodePinRequest,
} from '../../../src/api/contract/index.ts';
import type { Principal } from '../../core/auth/principal.ts';
import type { CoreTables } from '../../core/db/database.ts';
import { transaction } from '../../core/db/tenancy.ts';
import { notFound } from '../../core/errors.ts';
import type { AppServices } from '../../core/module.ts';
import { projectsDb } from '../code/projects-repo.ts';
import { projectView, visibleProjects } from '../code/projects-service.ts';
import { listPinnedSessions } from '../sessions/pins.ts';
import { iso, listGroups, setGroupPin, visibleProjectIds } from './groups.ts';
import { codeHomeDb } from './repo.ts';

const newestFirst = (a: CodePin, b: CodePin): number => Date.parse(b.pinnedAt) - Date.parse(a.pinnedAt);

export async function listPins(
  db: Kysely<CoreTables>,
  services: AppServices,
  principal: Principal,
): Promise<CodePinList> {
  const sessions = (await listPinnedSessions(services, principal)).sessions.map(
    ({ session, projectName }): CodePin => ({
      kind: 'session',
      pinnedAt: session.pinnedAt ?? session.updatedAt,
      session,
      projectName,
    }),
  );
  const pinned = await codeHomeDb(db)
    .selectFrom('code_project_pins')
    .select(['project_id', 'pinned_at'])
    .where('user_id', '=', principal.userId)
    .execute();
  const projects =
    pinned.length === 0
      ? []
      : await visibleProjects(projectsDb(db), principal)
          .where(
            'p.id',
            'in',
            pinned.map((pin) => pin.project_id),
          )
          .execute();
  const byId = new Map(projects.map((row) => [row.id, row]));
  const projectPins = pinned.flatMap((pin): CodePin[] => {
    const row = byId.get(pin.project_id);
    return row === undefined
      ? []
      : [
          {
            kind: 'project',
            pinnedAt: iso(pin.pinned_at),
            project: projectView(row as Parameters<typeof projectView>[0]),
          },
        ];
  });
  const groupPins = (await listGroups(db, principal)).groups.flatMap((group): CodePin[] =>
    group.pinnedAt === null ? [] : [{ kind: 'group', pinnedAt: group.pinnedAt, group }],
  );
  return { pins: [...sessions, ...projectPins, ...groupPins].sort(newestFirst).slice(0, CODE_PINS_MAX) };
}

/** Pins (keeping an existing pin's time) or unpins a project the person can see; answers its pin. */
async function setProjectPin(
  db: Kysely<CoreTables>,
  services: AppServices,
  principal: Principal,
  projectId: string,
  pinned: boolean,
): Promise<string | null> {
  if (!(await visibleProjectIds(db, principal, [projectId])).has(projectId)) throw notFound('The project');
  return transaction(db, async (trx) => {
    const h = codeHomeDb(trx);
    const mine = h
      .deleteFrom('code_project_pins')
      .where('user_id', '=', principal.userId)
      .where('project_id', '=', projectId);
    if (!pinned) {
      await mine.execute();
      return null;
    }
    await h
      .insertInto('code_project_pins')
      .values({ user_id: principal.userId, project_id: projectId, pinned_at: services.now() })
      .onConflict((oc) => oc.columns(['user_id', 'project_id']).doNothing())
      .execute();
    const row = await h
      .selectFrom('code_project_pins')
      .select('pinned_at')
      .where('user_id', '=', principal.userId)
      .where('project_id', '=', projectId)
      .executeTakeFirstOrThrow();
    return iso(row.pinned_at);
  });
}

export async function setPin(
  db: Kysely<CoreTables>,
  services: AppServices,
  principal: Principal,
  body: SetCodePinRequest,
): Promise<CodePinState> {
  const pinnedAt =
    body.kind === 'project'
      ? await setProjectPin(db, services, principal, body.targetId, body.pinned)
      : await setGroupPin(db, services, principal, body.targetId, body.pinned);
  return { kind: body.kind, targetId: body.targetId, pinnedAt };
}
