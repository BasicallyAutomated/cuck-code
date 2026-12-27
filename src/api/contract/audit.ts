/**
 * The audit log: the append-only record of what happened, its export and its tamper check (A2.20; the kept audit
 * module, server/features/audit). Was part of the admin console's contract (./admin.ts) until L.11 removed the
 * console; the paths are unchanged. The app is one local person, who may read their whole log.
 */
import type { CursorPage, Id, IsoTimestamp, PageQuery } from './common.ts';
import { defineApi, endpoint, type RequestOptions } from './define.ts';

/** What an audit event records. Each names its target kind (`AuditEvent.targetKind`). */
export const AUDIT_ACTIONS = [
  'member.invited',
  'member.joined',
  'member.roleChanged',
  'member.removed',
  'invite.revoked',
  'invite.declined',
  'role.created',
  'role.updated',
  'role.deleted',
  'org.updated',
  'project.created',
  'project.updated',
  'project.deleted',
  'project.memberAdded',
  'project.memberRemoved',
  'project.ownerChanged',
  /** A file or folder added from the Code tab's file tree (a new file, a new folder, an upload). */
  'project.filesAdded',
  'task.delegated',
  'task.reviewed',
  'conversation.shared',
  'conversation.unshared',
  'audit.exported',
  'moderation.dismissed',
  'moderation.contentRemoved',
  'moderation.warned',
  'moderation.suspended',
  'moderation.banned',
  'moderation.escalated',
  'approval.requested',
  'approval.decided',
  'approval.reassigned',
  'approval.cancelled',
  'approval.executed',
  'approval.completed',
  'approval.expired',
  'approval.escalated',
  'approval.routingUpdated',
  'trustPolicy.created',
  'trustPolicy.updated',
  'trustPolicy.deleted',
  'mcpConnection.created',
  'mcpConnection.updated',
  'mcpConnection.revoked',
  'mcpPolicy.updated',
  'mcp.write',
  /** The LAN page changed its own password (docs/architecture/lan-page.md › The page's own "Change password"). */
  'lanPage.passwordChanged',
  /** First-run onboarding made this person the app's admin (server/features/auth/onboarding.ts); target `member`. */
  'account.adminCreated',
  /**
   * An AutoHUB person made a new account here at the welcome (accounts phase 4a, server/features/app-link/
   * hub-welcome.ts); target `member`, the new person (`details`: the hub, their id there).
   */
  'account.hubCreated',
  /** An AutoHUB person linked an account they proved with its password, at the welcome; target `member`. */
  'account.hubLinked',
  /** A person removed one of their AutoHUB links (src/api/contract/directory.ts › unlinkMyAutohub); target `member`. */
  'account.hubUnlinked',
  /** An admin added a person to this app (src/api/contract/directory.ts › createPerson); target `member`. */
  'person.created',
  /** An admin disabled, enabled, promoted, demoted or renamed a person (`details` says which); target `member`. */
  'person.updated',
  /** An admin set a person's password; target `member`. */
  'person.passwordReset',
  /** A person changed their own password; target `member`. */
  'person.passwordChanged',
] as const;

export type AuditAction = (typeof AUDIT_ACTIONS)[number];

export type AuditTargetKind =
  | 'member'
  | 'invite'
  | 'role'
  | 'org'
  | 'project'
  | 'task'
  | 'conversation'
  /** A moderation case (src/api/contract/moderation.ts); its label is the case's target. */
  | 'moderationCase'
  /** An approval request (src/api/contract/approvals.ts); its label is the request's title. */
  | 'approval'
  /** A trust policy; its label is what it applies to. */
  | 'trustPolicy'
  /** A person's MCP connection (src/api/contract/mcp.ts); its label is the connection's. */
  | 'mcpConnection'
  /** The page the desktop app serves on the person's network; its label is the page's address. */
  | 'lanPage';

/** One entry of the audit log (`audit.view`): who did what to what, and when. Append-only on the server. */
export interface AuditEvent {
  readonly id: Id;
  readonly at: IsoTimestamp;
  readonly action: AuditAction;
  readonly actorId: Id;
  readonly actorName: string;
  readonly targetKind: AuditTargetKind;
  readonly targetId: Id;
  /** The target's name when the event happened (an email, a project's name). */
  readonly targetLabel: string;
  /** The client address the request came from, when the server records it. */
  readonly ipAddress: string | null;
}

/** Filters of the audit log (all optional; dates are the user's local days, `YYYY-MM-DD`, inclusive). */
export interface AuditFilters {
  readonly action?: AuditAction;
  readonly actorId?: Id;
  readonly from?: string;
  readonly to?: string;
  /** Matches the actor's name and the target's label (case-insensitive substring). */
  readonly q?: string;
}

/** A page of the audit log, ascending by (at, id) like every collection: no cursor = the newest events. */
export interface ListAuditEventsQuery extends PageQuery, AuditFilters {}

export type AuditExportFormat = 'csv' | 'json';

// The export file's format, the same from every backend (the mock and the reference server use these).

/** The file name of an audit export (`{date}` is the export's day, `YYYY-MM-DD`). */
export const AUDIT_EXPORT_FILE = { csv: 'audit-log-{date}.csv', json: 'audit-log-{date}.json' } as const;
export const auditExportFileName = (format: AuditExportFormat, day: string): string =>
  AUDIT_EXPORT_FILE[format].replace('{date}', day);
export const AUDIT_EXPORT_MIME = { csv: 'text/csv', json: 'application/json' } as const;
/** The CSV header row of an audit export; `auditCsvRow` writes the rows. A JSON export is the AuditEvent array. */
export const AUDIT_CSV_HEADER = ['time', 'action', 'actor', 'target', 'target_kind', 'ip_address'] as const;

const CSV_SPECIAL = /[",\n\r]/;
/** A cell a spreadsheet would run as a formula (CSV injection): written with a leading `'`. */
const CSV_FORMULA = /^[=+\-@\t\r]/;

/** One audit event as a CSV row (the columns of AUDIT_CSV_HEADER), quoted where needed. Names are data. */
export function auditCsvRow(event: AuditEvent): string {
  const cells = [event.at, event.action, event.actorName, event.targetLabel, event.targetKind, event.ipAddress ?? ''];
  return cells
    .map((cell) => (CSV_FORMULA.test(cell) ? `'${cell}` : cell))
    .map((cell) => (CSV_SPECIAL.test(cell) ? `"${cell.replaceAll('"', '""')}"` : cell))
    .join(',');
}

export interface ExportAuditEventsRequest extends AuditFilters {
  readonly format: AuditExportFormat;
}

/**
 * The export of every event matching the filters (not just the loaded pages), as a file to save. Inline content
 * keeps the contract simple; a backend with large logs answers a short-lived `downloadUrl` instead and the client
 * opens it (docs/recipes/collaboration.md › Audit log).
 */
export interface AuditExport {
  readonly fileName: string;
  readonly mimeType: string;
  readonly content: string;
  readonly eventCount: number;
}

/**
 * `intact`: every stored event still hashes to its link of the chain. `broken`: one was changed, removed or
 * reordered (`firstBrokenEventId` says where). `unsupported`: this backend keeps no hash chain.
 */
export type AuditChainStatus = 'intact' | 'broken' | 'unsupported';

/**
 * The audit log's tamper check (`audit.view`). The server chains the organisation's events: each event's hash covers
 * its fields and the hash of the event before it, so editing, deleting or reordering a stored event breaks every
 * link after it. Keeping `headHash` somewhere else (a ticket, a SIEM, a printout) later proves nothing up to it
 * changed, even for someone who can rewrite the whole table.
 */
export interface VerifyAuditLogResult {
  readonly status: AuditChainStatus;
  /** Events checked (the organisation's whole log). */
  readonly eventCount: number;
  readonly checkedAt: IsoTimestamp;
  /** The newest event's hash (hex), or null for an empty log or `unsupported`. */
  readonly headHash: string | null;
  /**
   * The oldest event whose link does not match; null unless `broken` (and when only the newest events were removed:
   * the remaining ones still chain, the stored end of the chain does not).
   */
  readonly firstBrokenEventId: Id | null;
}

// @gen:types

export const auditApi = defineApi({
  endpoints: {
    listAuditEvents: endpoint.get('/v1/admin/audit').query<ListAuditEventsQuery>().returns<CursorPage<AuditEvent>>(),
    /** Every event matching the filters, as a file (inline content). */
    exportAuditEvents: endpoint.post('/v1/admin/audit/export').body<ExportAuditEventsRequest>().returns<AuditExport>(),
    /** Re-checks the audit log's hash chain. */
    verifyAuditLog: endpoint.get('/v1/admin/audit/verify').returns<VerifyAuditLogResult>(),
    // @gen:endpoints
  },
  client: ({ request }) => ({
    listAuditEvents: (query: ListAuditEventsQuery, options?: RequestOptions) =>
      request('listAuditEvents', { query }, options),
    exportAuditEvents: (body: ExportAuditEventsRequest, options?: RequestOptions) =>
      request('exportAuditEvents', { body }, options),
    verifyAuditLog: (options?: RequestOptions) => request('verifyAuditLog', {}, options),
    // @gen:client
  }),
});
