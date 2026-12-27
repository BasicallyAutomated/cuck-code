/**
 * The fleet's alerts in the attention inbox (DESIGN.md § Resource reservations › Alerts; ledger A3.26, A3.28): work
 * waiting while a machine sits idle, and an urgent job waiting behind lower-priority work, are filed for the person
 * whose session the waiting job runs for (kind `parked`: their session waits on a machine). A job that runs for no
 * session is on the board only. Filed once per job and kind (the dedupe key), through the attention module's own
 * `fileItem`, never its tables.
 */
import { fileItem } from '../attention/service.ts';
import type { AppServices } from '../../core/module.ts';
import type { SessionTables } from '../sessions/store.ts';
import type { FleetAlert } from './machine.ts';

export async function fileFleetAlert(services: AppServices, alert: FleetAlert): Promise<boolean> {
  const sessionId = alert.kind === 'idle' ? alert.alarm.sessionId : alert.inversion.sessionId;
  if (sessionId === null) return false;
  const session = await services.db
    .$extendTables<SessionTables>()
    .selectFrom('agent_sessions')
    .select(['user_id', 'org_id', 'project_id'])
    .where('id', '=', sessionId)
    .executeTakeFirst();
  if (session === undefined) return false;
  const jobId = alert.kind === 'idle' ? alert.alarm.jobId : alert.inversion.waiting.id;
  await fileItem(
    services.db,
    services,
    { userId: session.user_id, orgId: session.org_id },
    {
      kind: 'parked',
      dedupeKey: `fleet:${alert.kind}:${jobId}`,
      projectId: session.project_id,
      source: { kind: 'session', sessionId },
      title: alert.text,
      partId: null,
      urgency: alert.kind === 'inversion' ? 'high' : 'normal',
      push: alert.kind === 'inversion',
    },
  );
  return true;
}
