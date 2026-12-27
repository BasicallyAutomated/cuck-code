/**
 * The audit log's mock fragment (src/api/contract/audit.ts) over the shared WorkspaceStore: filtered, paged newest
 * first, exported as CSV or JSON. The local person may read it all (L.11). Was part of the admin console's fragment.
 */
import {
  AUDIT_CSV_HEADER,
  AUDIT_EXPORT_MIME,
  auditCsvRow,
  auditExportFileName,
  type AuditEvent,
  type AuditFilters,
  type auditApi,
} from '../../contract/index.ts';
import { createAuditMocks } from '../../../mocks/audit.mock.ts';
import { arraySequence } from '../../../mocks/paginate.ts';
import { auditKey, WORKSPACE_ID } from '../../../mocks/workspace.mock.ts';
import type { MockFeature, MockFragment } from './context.ts';

/** The audit row an export writes names what was exported. */
const AUDIT_EXPORT_SUBJECT = 'Audit log' as const;

/** Whether an event passes the filters (dates compare the event's UTC day: the mock's simplification). */
function auditMatches(event: AuditEvent, filters: AuditFilters): boolean {
  if (filters.action !== undefined && event.action !== filters.action) return false;
  if (filters.actorId !== undefined && event.actorId !== filters.actorId) return false;
  const day = event.at.slice(0, 10);
  if (filters.from !== undefined && day < filters.from) return false;
  if (filters.to !== undefined && day > filters.to) return false;
  const needle = filters.q?.trim().toLowerCase() ?? '';
  return needle === '' || [event.actorName, event.targetLabel].some((text) => text.toLowerCase().includes(needle));
}

/** What the request log keeps: never the search text (user data). */
function logOf(query: { readonly q?: string }): unknown {
  const { q, ...rest } = query;
  return { query: { ...rest, ...(q === undefined ? {} : { q: '…' }) } };
}

export const createAuditMock: MockFeature<typeof auditApi> = (mock) => {
  const variants = mock.data.endpoints;
  const store = mock.workspace;
  return {
    listAuditEvents: ({ query }, ctx) =>
      mock.query('listAuditEvents', undefined, logOf(query), ctx, variants.listAuditEvents, (mode) => {
        if (mode === 'empty') return variants.listAuditEvents.empty;
        return mock.page(
          arraySequence(
            store.audit().filter((event) => auditMatches(event, query)),
            auditKey,
          ),
          query,
        );
      }),
    exportAuditEvents: ({ body }, ctx) =>
      mock.mutation('exportAuditEvents', logOf(body), ctx, variants.exportAuditEvents, () => {
        const events = [...store.audit().filter((event) => auditMatches(event, body))].reverse();
        const day = mock.iso().slice(0, 10);
        const content =
          body.format === 'csv'
            ? [AUDIT_CSV_HEADER.join(','), ...events.map(auditCsvRow)].join('\n')
            : JSON.stringify(events, null, 2);
        store.record('audit.exported', 'org', WORKSPACE_ID, AUDIT_EXPORT_SUBJECT);
        return {
          fileName: auditExportFileName(body.format, day),
          mimeType: AUDIT_EXPORT_MIME[body.format],
          content,
          eventCount: events.length,
        };
      }),
    // The mock keeps no hash chain: its log is intact by construction (a real check: server/features/audit).
    verifyAuditLog: (_params, ctx) =>
      mock.query('verifyAuditLog', undefined, null, ctx, variants.verifyAuditLog, (mode) => {
        if (mode === 'empty') return variants.verifyAuditLog.empty;
        const events = store.audit();
        return {
          ...variants.verifyAuditLog.populated,
          eventCount: events.length,
          checkedAt: mock.iso(),
          headHash: events.length === 0 ? null : variants.verifyAuditLog.populated.headHash,
        };
      }),
    // @gen:handlers
  };
};

/** The audit log's fragment for the mock backend's table (./fragments.ts): loaded on its first request. */
export const auditMockFragment: MockFragment<typeof auditApi> = { data: createAuditMocks, handlers: createAuditMock };
