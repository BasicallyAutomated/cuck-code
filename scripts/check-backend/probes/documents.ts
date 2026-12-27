/** Probes for the documents feature (removed with it by `pnpm feature:remove documents`). */
import { CAPABILITIES } from '../../../config/capabilities.ts';
import { idOf, type Probes } from './types.ts';

const cleanup = { endpoint: 'deleteDocument', path: (result: unknown) => ({ documentId: idOf(result) }) } as const;

export const documentsProbes: Probes = {
  createDocument: {
    write: {
      body: () => ({ title: 'Conformance kit', body: '# Conformance kit\n' }),
      cleanup,
      // A spreadsheet (CAPABILITIES.documents.spreadsheets): the same endpoint with `kind` and sparse `sheet` content.
      also: CAPABILITIES.documents.spreadsheets
        ? [
            {
              name: 'a spreadsheet',
              body: () => ({
                title: 'Conformance kit sheet',
                body: '',
                kind: 'sheet',
                sheet: {
                  sheets: [
                    {
                      id: 'sheet-1',
                      name: 'Sheet 1',
                      rowCount: 100,
                      columnCount: 26,
                      cells: { A1: { input: 'Total' }, B1: { input: '=SUM(B2:B3)', style: { bold: true } } },
                    },
                  ],
                },
              }),
              cleanup,
            },
          ]
        : [],
    },
  },
};
