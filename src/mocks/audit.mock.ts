/**
 * Stub data for the audit log (src/api/contract/audit.ts): the variants per endpoint, for the `?mock=` grammar
 * (empty, error, loading) and the schema tests. The populated log is the workspace's (src/mocks/workspace.mock.ts),
 * served by the worker's WorkspaceStore. Was part of the admin console's mock data until L.11.
 */
import type { AuditEvent, AuditExport, CursorPage, VerifyAuditLogResult } from '../api/contract/index.ts';
import { apiError } from './errors.ts';
import { wholePage } from './paginate.ts';
import type { MockMutationVariants, MockVariants } from './types.ts';
import { auditSeed } from './workspace.mock.ts';

const unavailable = (endpoint: string) =>
  apiError('unavailable', 'The audit log is temporarily unavailable.', `mock-req-${endpoint}`, true);

const EMPTY_PAGE = { data: [], prevCursor: null, nextCursor: null } as const;

export function createAuditMocks() {
  return {
    listAuditEvents: {
      populated: wholePage(auditSeed()),
      empty: EMPTY_PAGE,
      error: unavailable('list-audit-events'),
      loading: { delayMs: 1_600 },
    } satisfies MockVariants<CursorPage<AuditEvent>>,
    exportAuditEvents: {
      success: { fileName: 'audit-log.csv', mimeType: 'text/csv', content: '', eventCount: 0 },
      error: unavailable('export-audit-events'),
    } satisfies MockMutationVariants<AuditExport>,
    verifyAuditLog: {
      populated: {
        status: 'intact',
        eventCount: 6,
        checkedAt: '2026-05-04T09:30:00.000Z',
        headHash: '9f2c4e1ab07d3c58e6f1a2b4c9d0e7f3a5b8c1d2e4f6a7b9c0d1e2f3a4b5c6d7',
        firstBrokenEventId: null,
      },
      empty: {
        status: 'intact',
        eventCount: 0,
        checkedAt: '2026-05-04T09:30:00.000Z',
        headHash: null,
        firstBrokenEventId: null,
      },
      error: apiError('unavailable', 'The audit log could not be checked.', 'mock-req-verify-audit-log', true),
      loading: { delayMs: 1_600 },
    } satisfies MockVariants<VerifyAuditLogResult>,
    // @gen:mock-variants
  };
}
