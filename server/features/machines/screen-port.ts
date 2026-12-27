/**
 * The worker screen `screenshot_page` reaches with `screen: true` (A3.23, packages/agent-runtime/src/tools/
 * screenshots/index.ts): for one person, the open lease their session holds on a connected worker, and through it
 * protocol 1.3 `screen.capture` (packages/tool-host/src/wire/worker-hub.ts). No such lease answers null (the tool
 * refuses: a worker's screen is reached only through a lease). Each capture is written to the lease's tool audit
 * before it is sent, like every call on a lease.
 */
import type { WorkerScreenPort } from '../../../packages/agent-runtime/src/tools/screenshots/index.ts';
import type { MachinesDb } from './repo.ts';
import type { MachinesService } from './service.ts';

export function machineScreenPort(service: MachinesService, db: MachinesDb, userId: string): WorkerScreenPort {
  return {
    async capture(sessionId, order) {
      const live = service.leaseOfSession(sessionId, userId);
      if (live === undefined) return null;
      const audit = await db
        .insertInto('machine_tool_audit')
        .values({ lease_id: live.lease.id, tool: 'screen.capture', target: null, ok: null })
        .returning('id')
        .executeTakeFirstOrThrow();
      const shot = await live.link.screenCapture(live.lease.id, order);
      await db.updateTable('machine_tool_audit').set({ ok: shot.ok }).where('id', '=', audit.id).execute();
      return shot.ok
        ? { ok: true, mediaType: shot.mediaType, width: shot.width, height: shot.height, data: shot.data }
        : { ok: false, reason: shot.reason, error: shot.error };
    },
  };
}
