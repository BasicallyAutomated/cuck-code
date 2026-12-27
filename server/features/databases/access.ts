/**
 * Who may do what with an organisation's databases and deployments (pure; the organisation role permissions of
 * src/api/contract/permissions.ts, as the code projects read them: ../code/projects-repo.ts › viewerOf).
 *
 *   see       the list, each one's notes and links          `projects.view` in that organisation (guests too)
 *   manage    add, change, remove, link, unlink, notes      `projects.manage` there (owners, admins), or an app admin
 *   use data  browse, query, propose a row change, ask to   the same as manage: a database's rows and a deployment's
 *             stop or restart a deployment                  life are the organisation's managers' (each write and each
 *                                                           stop or restart still waits for the person's press)
 *   a file    a SQLite database is a file on THIS machine:  only this app's admins add one (it reads the engine's disk)
 *
 * Only the organisation the request acts in is ever reached (`x-cuck-account`): another organisation's rows answer
 * not found, as if they were not there.
 */
import { can, isServerAdmin, type Principal } from '../../core/auth/principal.ts';

/** The organisation the request acts in, or null (work outside every organisation reaches none). */
export const currentOrg = (principal: Principal): string | null => principal.org?.id ?? null;

/** Whether `principal` sees the organisation `orgId`'s databases and deployments (names, notes, links). */
export function maySee(principal: Principal, orgId: string): boolean {
  return currentOrg(principal) === orgId && (can(principal, 'projects.view') || isServerAdmin(principal));
}

/** Whether `principal` adds, changes, links and removes them, and uses their data and controls. */
export function mayManage(principal: Principal, orgId: string): boolean {
  return currentOrg(principal) === orgId && (can(principal, 'projects.manage') || isServerAdmin(principal));
}

/** Whether `principal` may name a file on this engine's machine as a SQLite database. */
export const mayAddFile = (principal: Principal): boolean => isServerAdmin(principal);
