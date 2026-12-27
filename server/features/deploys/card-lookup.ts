/**
 * Finds the approval row behind a deploy card id for the session that filed it (the `check_approval` read): the id
 * `request_deploy` returns is the desk's `deploy-<uuid>`, kept in the row's `meta.deployCard`, and is not the row's
 * own id. Only the filing session sees its card: another session's id (or none) is no card at all.
 */
import type { Kysely } from 'kysely';
import type { CoreTables } from '../../core/db/database.ts';
import { approvalsDb } from '../approvals/repo.ts';

const PREFIX = 'deploy-';

/** The card id as the desk writes it, from the id with or without the prefix. */
export function deployCardId(id: string): string {
  return id.startsWith(PREFIX) ? id : `${PREFIX}${id}`;
}

function cardOf(meta: unknown): string | null {
  let value = meta;
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value) as unknown;
    } catch {
      return null;
    }
  }
  if (typeof value !== 'object' || value === null) return null;
  const card = (value as Record<string, unknown>)['deployCard'];
  return typeof card === 'string' ? card : null;
}

export async function findDeployCardApproval(
  db: Kysely<CoreTables>,
  sessionId: string | undefined,
  id: string,
): Promise<{ readonly id: string; readonly orgId: string } | null> {
  if (sessionId === undefined) return null;
  const wanted = deployCardId(id);
  const rows = await approvalsDb(db)
    .selectFrom('approval_requests')
    .select(['id', 'org_id', 'meta'])
    .where('tool', '=', 'request_deploy')
    .where('requester_id', '=', `session:${sessionId}`)
    .orderBy('created_at', 'desc')
    .limit(200)
    .execute();
  const row = rows.find((r) => cardOf(r.meta) === wanted);
  return row === undefined ? null : { id: row.id, orgId: row.org_id };
}
