/**
 * The Spending tab's downloads: a group table as CSV, built in the browser from the same rows the table shows
 * (`toDelimited`, so quoting is RFC 4180), and the calls' CSV the server writes (`GET /v1/ai-ledger/export`). Both
 * go to the platform's file saver from inside the click.
 */
import type { SaveFileRequest } from '../../platform/types.ts';
import { toDelimited } from '../../lib/sheets/csv.ts';
import type { SpendRow } from './chart-data.ts';

/** A cell a spreadsheet would run as a formula (CSV injection) gets a leading `'`. */
const FORMULA = /^[=+\-@\t\r]/;
const safe = (cell: string): string => (FORMULA.test(cell) ? `'${cell}` : cell);

export interface GroupCsvHeader {
  readonly group: string;
  readonly calls: string;
  readonly cost: string;
  readonly billed: string;
  readonly tokens: string;
  readonly unpricedCalls: string;
  readonly unpricedTokens: string;
}

/** The rows as CSV: one line per row, cost empty when unpriced (never 0), `billed` yes or no. */
export function groupCsv(rows: readonly SpendRow[], header: GroupCsvHeader): string {
  return toDelimited(
    [
      [
        header.group,
        header.calls,
        header.cost,
        header.billed,
        header.tokens,
        header.unpricedCalls,
        header.unpricedTokens,
      ],
      ...rows.map((row) => [
        safe(row.label),
        String(row.calls),
        row.cost === null ? '' : String(row.cost),
        row.equivalent ? 'no' : 'yes',
        String(row.tokens),
        String(row.unpricedCalls),
        String(row.unpricedTokens),
      ]),
    ],
    ',',
  );
}

/** The downloads' file names (no extension): file names, not copy. */
export const SPEND_FILE_NAMES = {
  overTime: 'spending-over-time',
  system: 'spending-by-system',
  project: 'spending-by-project',
  session: 'spending-by-session',
  model: 'spending-by-model',
  account: 'spending-by-account',
  calls: 'ai-calls',
} as const;

export const csvFile = (name: string, data: Blob | string): SaveFileRequest => ({
  name: `${name}.csv`,
  type: 'text/csv;charset=utf-8',
  data,
});
