/**
 * The project a chat with no project works in (2026-12-11).
 *
 * A Chat-tab chat stays in the person's chats container (it never moves is still there for
 * that); `agent_sessions.working_project_id` (migration 0040) names a project it works in. Its agent sets it with
 * `work_in_project` (agent-runtime's tools/working-project), the person with the chat's header menu
 * (`updateCodeSession` › `workingProjectId`). Each turn then reads the chat as that project's (`turnPlaceOf`): its
 * folder, its tools (files, shell, git, tests, previews, the browser), its instructions, on this app's agent and on
 * Claude Code alike; and it may move to another project at any time, which a project's own chat cannot. A project the
 * person can no longer work in is read as none. A reply's tools are fixed when it starts, so the agent's move queues
 * the next reply (./own-lane-tool.ts › queueNextReply).
 */
import { randomUUID } from 'node:crypto';
import type { ContextSection, LedgerContext } from '@cuckcode/agent-runtime';
import type { WorkingProjectAccess } from '@cuckcode/agent-runtime/tools';
import type { Principal } from '../../core/auth/principal.ts';
import { withTenant } from '../../core/db/tenancy.ts';
import { isUuid } from '../../core/ids.ts';
import type { AppServices } from '../../core/module.ts';
import { reachableProjects } from '../code/cross-project/resolve.ts';
import { openForCode } from '../code/workspace.ts';
import { queueNextReply } from './own-lane-tool.ts';
import { isChatsContainer } from './projectless-runtime.ts';
import { sessionsDb } from './store.ts';

export interface WorkingProject {
  readonly id: string;
  readonly name: string;
}

const tenantOf = (principal: Principal) => ({ userId: principal.userId, orgId: principal.org?.id ?? null });

async function rowOf(services: AppServices, principal: Principal, sessionId: string) {
  if (!isUuid(sessionId)) return null;
  const row = await withTenant(services.db, tenantOf(principal), (db) =>
    sessionsDb(db)
      .selectFrom('agent_sessions')
      .select(['project_id', 'working_project_id', 'parent_id', 'ledger'])
      .where('id', '=', sessionId)
      .executeTakeFirst(),
  );
  return row ?? null;
}

/** `projectId` opened for work by the person, or null (gone, hidden, or theirs to read only). */
async function workable(
  services: AppServices,
  principal: Principal,
  projectId: string,
): Promise<WorkingProject | null> {
  const project = await withTenant(services.db, tenantOf(principal), (db) =>
    openForCode(db, services, principal, projectId, 'work'),
  ).catch(() => null);
  return project === null ? null : { id: project.id, name: project.name };
}

/** The project a chat with no project works in now (one the person can still work in), or null. */
export async function workingProjectOf(
  services: AppServices,
  principal: Principal,
  sessionId: string,
): Promise<WorkingProject | null> {
  const row = await rowOf(services, principal, sessionId);
  if (row?.working_project_id == null) return null;
  if (!(await isChatsContainer(services, row.project_id))) return null;
  return workable(services, principal, row.working_project_id);
}

export type SetWorking =
  { readonly ok: true; readonly project: WorkingProject | null } | { readonly ok: false; readonly reason: string };

/**
 * Points a chat with no project at the project `words` names (its id or exact name), or at none when null. Refused in
 * a project's own chat, a worker, and for a project the person cannot work in.
 */
export async function setWorkingProject(
  services: AppServices,
  principal: Principal,
  sessionId: string,
  words: string | null,
): Promise<SetWorking> {
  const row = await rowOf(services, principal, sessionId);
  if (row === null) return { ok: false, reason: 'this chat was not found' };
  if (!(await isChatsContainer(services, row.project_id)))
    return { ok: false, reason: 'this chat is a project’s own: it works in its project' };
  if (row.parent_id !== null) return { ok: false, reason: 'a worker works where its parent chat works' };
  let project: WorkingProject | null = null;
  if (words !== null) {
    const wanted = words.trim();
    const all = await reachableProjects(services, principal);
    const matches = isUuid(wanted)
      ? all.filter((each) => each.id === wanted)
      : all.filter((each) => each.name.trim().toLowerCase() === wanted.toLowerCase());
    if (matches.length === 0)
      return {
        ok: false,
        reason: `no project you can reach is "${wanted}"; projects: ${all
          .slice(0, 20)
          .map((each) => `${each.name} (${each.id})`)
          .join('; ')}`,
      };
    if (matches.length > 1)
      return { ok: false, reason: `"${wanted}" names ${String(matches.length)} projects: name one by its id` };
    const [found] = matches as [(typeof matches)[number]];
    project = await workable(services, principal, found.id);
    if (project === null) return { ok: false, reason: `you can read ${found.name} but not change it` };
  }
  await withTenant(services.db, tenantOf(principal), (db) =>
    sessionsDb(db)
      .updateTable('agent_sessions')
      .set({ working_project_id: project?.id ?? null })
      .where('id', '=', sessionId)
      .execute(),
  );
  return { ok: true, project };
}

/**
 * A turn's view of its chat: a chat with no project that works in a project is that project's for the turn (its
 * folder, tools and instructions); one that works in none stays projectless.
 */
export async function turnPlaceOf<S extends { readonly id: string; readonly projectId: string }>(
  services: AppServices,
  principal: Principal,
  session: S,
): Promise<{ readonly session: S; readonly projectless: boolean; readonly working: WorkingProject | null }> {
  if (!(await isChatsContainer(services, session.projectId))) return { session, projectless: false, working: null };
  const working = await workingProjectOf(services, principal, session.id);
  return working === null
    ? { session, projectless: true, working: null }
    : { session: { ...session, projectId: working.id }, projectless: false, working };
}

/** What a working turn is told first: where it works, and that it can move. */
export const workingSection = (project: WorkingProject): ContextSection => ({
  kind: 'instructions',
  label: 'This chat',
  text:
    `This chat is in the Chat tab (it has no project of its own) and works in the project ${project.name} ` +
    `(${project.id}): you have its folder and every tool of its chats. To work in another of the person's projects, ` +
    'or in none, call work_in_project; your next reply then starts there by itself.',
});

const nextReplyInput = (project: WorkingProject | null, reason: string): string =>
  project === null
    ? `Continue with no project: this reply has no folder. You moved because: ${reason}. Pick up where the last reply left it.`
    : `Continue in ${project.name}: this reply works in its folder with its tools. You moved here because: ${reason}. ` +
      'Pick up the work where the last reply left it.';

/** `work_in_project`'s host: the chat's row decides (its turn may read as a project's). */
export function workingProjectAccess(services: AppServices, principal: Principal): WorkingProjectAccess {
  return {
    async set(session, words, reason) {
      const done = await setWorkingProject(services, principal, session.id, words);
      if (!done.ok) return done;
      const row = await rowOf(services, principal, session.id);
      if (row !== null) {
        const ledger = (typeof row.ledger === 'string' ? JSON.parse(row.ledger) : row.ledger) as LedgerContext;
        await queueNextReply(
          services,
          principal,
          { id: session.id, projectId: row.project_id },
          ledger,
          nextReplyInput(done.project, reason),
          `working-project:${session.id}:${randomUUID()}`,
        );
      }
      return {
        ok: true,
        value: {
          project: done.project,
          next: 'Make no more changes in this reply: end it with a short note. Your next reply starts by itself there.',
        },
      };
    },
  };
}
