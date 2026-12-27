/**
 * The audit module: the organisation's audit log v2 (src/api/contract/admin.ts › audit endpoints) — append-only,
 * hash-chained (./chain.ts), filtered and paged, exported (CSV/JSON, itself an audit event) and verified. Other
 * modules append through the `recordAudit` hook (server/core/events.ts) in their own transaction:
 *
 *   await ctx.services.hooks.recordAudit(ctx.db, { orgId, action: 'member.removed', actorId, actorName,
 *     targetKind: 'member', targetId, targetLabel: email, ipAddress: ctx.request.ip, details: { roleId } });
 *
 * Removing it: delete this folder and its line in server/features/index.ts; `recordAudit` calls become no-ops and
 * the audit endpoints answer 404 (the client's `admin.auditLog` switch hides the section).
 */
import {
  auditEventPageSchema,
  auditExportSchema,
  exportAuditEventsRequestSchema,
  listAuditEventsQuerySchema,
  verifyAuditLogResultSchema,
} from '../../../src/api/worker/http/audit.ts';
import { requirePermission, type Principal } from '../../core/auth/principal.ts';
import { forbidden } from '../../core/errors.ts';
import { signedIn, type HandlerContext } from '../../core/http/routes.ts';
import { defineModule } from '../../core/module.ts';
import { auditDb } from './repo.ts';
import { exportEvents, listEvents, record, verifyChain } from './service.ts';

/** Exports and verifications read the whole log: a few a minute per client. */
const HEAVY_READ = { limit: 20, windowSeconds: 60 } as const;

/** The signed-in viewer of the log and its organisation (`audit.view`). */
function viewer(ctx: HandlerContext): { principal: Principal; orgId: string } {
  const principal = signedIn(ctx);
  requirePermission(principal, 'audit.view');
  const orgId = principal.org?.id;
  if (orgId === undefined) throw forbidden('No current organisation.');
  return { principal, orgId };
}

export const auditModule = defineModule({
  id: 'audit',
  migrations: new URL('./migrations/', import.meta.url),
  routes(routes, services) {
    routes.add(
      'listAuditEvents',
      { query: listAuditEventsQuerySchema, response: auditEventPageSchema },
      async ({ query, ctx }) => {
        viewer(ctx);
        return listEvents(auditDb(ctx.db), query);
      },
    );
    routes.add(
      'exportAuditEvents',
      {
        body: exportAuditEventsRequestSchema,
        response: auditExportSchema,
        rateLimit: { bucket: 'audit.export', ...HEAVY_READ },
      },
      async ({ body, ctx }) => {
        const { principal, orgId } = viewer(ctx);
        return exportEvents(auditDb(ctx.db), services, principal, orgId, body, ctx.request.ip);
      },
    );
    routes.add(
      'verifyAuditLog',
      { response: verifyAuditLogResultSchema, rateLimit: { bucket: 'audit.verify', ...HEAVY_READ } },
      async ({ ctx }) => {
        const { orgId } = viewer(ctx);
        return verifyChain(auditDb(ctx.db), services, orgId);
      },
    );
  },
  hooks: { recordAudit: record },
});
