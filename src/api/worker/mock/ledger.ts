/**
 * The AI ledger's mock fragment: the sample rows, filtered by account, project, session, system, role, feature, model,
 * period and the mis-billed flag, and the same rows as the CSV export (the engine's columns: ledgerCsv).
 */
import { ledgerCsv, LEDGER_EXPORT_MIME, type LedgerRow, type ledgerApi } from '../../contract/index.ts';
import { createLedgerMocks, LEDGER_MOCK_ROWS } from '../../../mocks/ledger.mock.ts';
import { logParamsOf } from '../backend.ts';
import type { MockFeature, MockFragment } from './context.ts';

interface Filters {
  readonly accountId?: string;
  readonly projectId?: string;
  readonly sessionId?: string;
  readonly system?: string;
  readonly role?: string;
  readonly feature?: string;
  readonly model?: string;
  readonly from?: string;
  readonly to?: string;
}

const matches = (row: LedgerRow, q: Filters): boolean =>
  (q.accountId === undefined || row.accountId === q.accountId) &&
  (q.projectId === undefined || row.projectId === q.projectId) &&
  (q.sessionId === undefined || row.sessionId === q.sessionId) &&
  (q.system === undefined || row.system === q.system) &&
  (q.role === undefined || row.role === q.role) &&
  (q.feature === undefined || row.feature === q.feature) &&
  (q.model === undefined || row.modelId === q.model) &&
  (q.from === undefined || Date.parse(row.at) >= Date.parse(q.from)) &&
  (q.to === undefined || Date.parse(row.at) < Date.parse(q.to));

export const createLedgerMock: MockFeature<typeof ledgerApi> = (mock) => {
  const { listAiLedger, getAiAccountReport, exportAiLedger } = mock.data.endpoints;
  return {
    listAiLedger: (params, ctx) =>
      mock.query('listAiLedger', undefined, logParamsOf(params), ctx, listAiLedger, (mode) => {
        if (mode === 'empty') return listAiLedger.empty;
        const q = params.query;
        const rows = listAiLedger.populated.rows
          .filter((row) => matches(row, q))
          .filter((row) => q.misbilledOnly !== true || row.misbilled)
          .slice(0, q.limit);
        return { rows, nextCursor: null };
      }),
    getAiAccountReport: (params, ctx) =>
      mock.query('getAiAccountReport', undefined, logParamsOf(params), ctx, getAiAccountReport, (mode) =>
        mode === 'empty' ? getAiAccountReport.empty : getAiAccountReport.populated,
      ),
    exportAiLedger: (params, ctx) =>
      mock.query('exportAiLedger', undefined, logParamsOf(params), ctx, exportAiLedger, (mode) => {
        const rows = mode === 'empty' ? [] : LEDGER_MOCK_ROWS.filter((row) => matches(row, params.query));
        return new Blob([ledgerCsv(rows)], { type: LEDGER_EXPORT_MIME });
      }),
  };
};

export const ledgerMockFragment: MockFragment<typeof ledgerApi> = {
  data: createLedgerMocks,
  handlers: createLedgerMock,
};
