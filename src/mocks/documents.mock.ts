/**
 * Stub data for the documents feature: ALL of its mock data lives here, keyed by endpoint id (the `?mock=`
 * grammar picks a variant), plus the seeded documents the mock backend serves and edits in memory, and the pure
 * helpers it shapes answers with (excerpt, search, order). Timestamps are fixed relative to MOCK_EPOCH_MS, so every
 * run is reproducible. Text may contain `{appName}`; the backend resolves it from the brand.
 */
import type {
  DeleteDocumentResult,
  DocumentList,
  DocumentListQuery,
  DocumentSort,
  DocumentSummary,
  DocumentVersionList,
  MarkdownDocument,
  SheetAssistRequest,
  SheetAssistResult,
  SheetCellData,
  SheetCellStyle,
  SheetContent,
  SheetData,
} from '../api/contract/index.ts';
import { CAPABILITIES } from '../../config/capabilities.ts';
import { blankSheetData, SHEET_DEFAULTS } from '../api/contract/index.ts';
import { describeFormula, extendSeries, shiftFormula } from '../lib/sheets/index.ts';
import { MOCK_EPOCH_MS } from './chat.mock.ts';
import { apiError } from './errors.ts';
import type { MockMutationVariants, MockVariants } from './types.ts';

const HOUR_MS = 60 * 60_000;
const DAY_MS = 24 * HOUR_MS;

const at = (msBefore: number): string => new Date(MOCK_EPOCH_MS - msBefore).toISOString();

/** The documents a fresh backend holds, newest edit first. */
export function seedDocuments(): MarkdownDocument[] {
  return [
    {
      id: 'doc-weekly-sync',
      title: 'Weekly sync — 29 September',
      body: [
        '## Attendees',
        '',
        'Priya, Tomás, Wen and Sam.',
        '',
        '## Decisions',
        '',
        '- Ship search behind a setting first, then turn it on for everyone after a week.',
        '- Keep the old export format until the end of the quarter.',
        '',
        '## Action items',
        '',
        '1. **Tomás:** write the migration note for the export change.',
        '2. **Wen:** share the latency numbers from the staging run.',
        '3. **Sam:** book a design review for the empty states.',
        '',
        '> Next sync moves to Thursday because of the holiday.',
      ].join('\n'),
      createdAt: at(1 * DAY_MS + 3 * HOUR_MS),
      updatedAt: at(2 * HOUR_MS),
      version: 4,
    },
    {
      id: 'doc-search-spec',
      title: 'Search API — design spec',
      body: [
        '# Search API',
        '',
        'One endpoint that searches titles and bodies, so every list in {appName} can filter the same way.',
        '',
        '## Request',
        '',
        '```http',
        'GET /v1/search?q=release&limit=20',
        '```',
        '',
        '| Parameter | Type   | Notes                          |',
        '| --------- | ------ | ------------------------------ |',
        '| `q`       | string | Case-insensitive, trimmed      |',
        '| `limit`   | number | 1 to 100, default 20           |',
        '',
        '## Open questions',
        '',
        '- Do we rank by recency or by match quality?',
        '- ~~Highlight matches on the server~~ (decided: the client highlights).',
      ].join('\n'),
      createdAt: at(9 * DAY_MS),
      updatedAt: at(1 * DAY_MS + 5 * HOUR_MS),
      version: 12,
    },
    {
      id: 'doc-planning-notes',
      title: 'Q4 planning notes',
      body: [
        'Rough notes from the planning session. *Not final.*',
        '',
        '### Themes',
        '',
        '- Faster first load on slow connections',
        '- Calmer notifications: fewer, better timed',
        '- Offline drafts for documents',
        '',
        '### Risks',
        '',
        'The offline work depends on the storage review, which has no date yet.',
      ].join('\n'),
      createdAt: at(16 * DAY_MS),
      updatedAt: at(3 * DAY_MS),
      version: 7,
    },
    {
      id: 'doc-onboarding',
      title: 'Onboarding checklist',
      body: [
        'Everything a new teammate needs in their first week.',
        '',
        '- [x] Laptop and accounts',
        '- [x] Read the architecture overview',
        '- [ ] Pair on a small bug fix',
        '- [ ] Present one thing you learned on Friday',
        '',
        'Questions go in the `#welcome` channel.',
      ].join('\n'),
      createdAt: at(40 * DAY_MS),
      updatedAt: at(6 * DAY_MS),
      version: 3,
    },
    {
      id: 'doc-reading-list',
      title: 'Reading list',
      body: [
        'Articles worth a second read.',
        '',
        '1. [Inclusive components](https://inclusive-components.design/) — patterns that work for everyone.',
        '2. [Designing calm technology](https://calmtech.com/) — attention as a scarce resource.',
        '3. [The web we want](https://web.dev/) — performance and accessibility in practice.',
      ].join('\n'),
      createdAt: at(70 * DAY_MS),
      updatedAt: at(21 * DAY_MS),
      version: 2,
    },
  ];
}

/** A sheet's cells from rows of inputs (row 1 first; '' leaves a cell out), with styles by address. */
function cellsOf(
  rows: readonly (readonly string[])[],
  styles: Readonly<Record<string, SheetCellData['style']>> = {},
): Record<string, SheetCellData> {
  const cells: Record<string, SheetCellData> = {};
  rows.forEach((row, r) => {
    row.forEach((input, c) => {
      if (input !== '') cells[`${String.fromCharCode(65 + c)}${String(r + 1)}`] = { input };
    });
  });
  for (const [address, style] of Object.entries(styles)) {
    if (style !== undefined) cells[address] = { ...cells[address], style };
  }
  return cells;
}

const sheetOf = (id: string, name: string, cells: SheetData['cells'], extra: Partial<SheetData> = {}): SheetData => ({
  id,
  name,
  rowCount: SHEET_DEFAULTS.rows,
  columnCount: SHEET_DEFAULTS.columns,
  cells,
  ...extra,
});

const HEADER = { bold: true, fill: 'neutral' } as const;
const USD = { format: { kind: 'currency', currency: 'USD', decimals: 0 } } as const;

/**
 * The spreadsheets a fresh backend holds (CAPABILITIES.documents.spreadsheets; the mock seeds them only when the
 * switch is on): a budget with formulas across two sheets, a chart and frozen header, and a sign-up list with a
 * header-row filter.
 */
export function seedSheetDocuments(): MarkdownDocument[] {
  const budget: SheetContent = {
    sheets: [
      sheetOf(
        'sheet-budget',
        'Budget',
        cellsOf(
          [
            ['Category', 'Q3', 'Q4', 'Change', 'Share of Q4'],
            ['Hosting', '1200', '1450', '=C2-B2', '=C2/C$8'],
            ['Design', '3000', '2600', '=C3-B3', '=C3/C$8'],
            ['Support', '1800', '2100', '=C4-B4', '=C4/C$8'],
            ['Marketing', '2500', '3200', '=C5-B5', '=C5/C$8'],
            ['Travel', '900', '650', '=C6-B6', '=C6/C$8'],
            ['Training', '400', '=Rates!B2*4', '=C7-B7', '=C7/C$8'],
            ['Total', '=SUM(B2:B7)', '=SUM(C2:C7)', '=C8-B8', '=C8/C$8'],
          ],
          {
            A1: HEADER,
            B1: { ...HEADER, align: 'end' },
            C1: { ...HEADER, align: 'end' },
            D1: { ...HEADER, align: 'end' },
            E1: { ...HEADER, align: 'end' },
            ...Object.fromEntries<SheetCellStyle>(
              [2, 3, 4, 5, 6, 7].flatMap((row): [string, SheetCellStyle][] => [
                [`B${String(row)}`, USD],
                [`C${String(row)}`, USD],
                [`D${String(row)}`, USD],
                [`E${String(row)}`, { format: { kind: 'percent', decimals: 1 } }],
              ]),
            ),
            A8: { bold: true },
            B8: { ...USD, bold: true },
            C8: { ...USD, bold: true },
            D8: { ...USD, bold: true, color: 'accent' },
            E8: { bold: true, format: { kind: 'percent', decimals: 0 } },
          },
        ),
        {
          columnWidths: { '0': 140, '4': 110 },
          frozen: { rows: 1, columns: 1 },
          charts: [{ id: 'chart-budget', type: 'bar', range: 'A1:C7', title: 'Q3 and Q4 by category' }],
        },
      ),
      sheetOf(
        'sheet-rates',
        'Rates',
        cellsOf(
          [
            ['Item', 'Rate'],
            ['Workshop seat', '150'],
            ['Hourly support', '45'],
          ],
          { A1: HEADER, B1: HEADER, B2: USD, B3: USD },
        ),
      ),
    ],
  };
  const signups: SheetContent = {
    sheets: [
      sheetOf(
        'sheet-signups',
        'Sign-ups',
        cellsOf(
          [
            ['Name', 'Team', 'Session', 'Date', 'Seats'],
            ['Priya', 'Design', 'Workshop', '2026-10-20', '2'],
            ['Tomás', 'Engineering', 'Talk', '2026-10-21', '1'],
            ['Wen', 'Engineering', 'Workshop', '2026-10-20', '3'],
            ['Sam', 'Support', 'Talk', '2026-10-21', '1'],
            ['Ana', 'Design', 'Lunch', '2026-10-22', '4'],
            ['', '', '', 'Total seats', '=SUM(E2:E6)'],
          ],
          {
            A1: HEADER,
            B1: HEADER,
            C1: HEADER,
            D1: HEADER,
            E1: HEADER,
            D7: { bold: true, align: 'end' },
            E7: { bold: true },
            C2: { fill: 'accent' },
            C4: { fill: 'accent' },
            ...Object.fromEntries<SheetCellStyle>(
              [2, 3, 4, 5, 6].map((row): [string, SheetCellStyle] => [`D${String(row)}`, { format: { kind: 'date' } }]),
            ),
          },
        ),
        { columnWidths: { '3': 130 }, filter: { headerRow: 0, hidden: {} }, frozen: { rows: 1, columns: 0 } },
      ),
    ],
  };
  return [
    {
      id: 'doc-q4-budget',
      title: 'Q4 budget',
      body: '',
      kind: 'sheet',
      sheet: budget,
      createdAt: at(12 * DAY_MS),
      updatedAt: at(5 * HOUR_MS),
      version: 9,
    },
    {
      id: 'doc-signups',
      title: 'Workshop sign-ups',
      body: '',
      kind: 'sheet',
      sheet: signups,
      createdAt: at(4 * DAY_MS),
      updatedAt: at(2 * DAY_MS),
      version: 5,
    },
  ];
}

/** A new spreadsheet's content when the create request brings none. */
export const blankSheetContent = (): SheetContent => ({ sheets: [blankSheetData('sheet-1', 'Sheet 1')] });

/** The stored inputs of a workbook as plain text, row by row (search and the list's excerpt). */
export function sheetText(content: SheetContent | undefined): string {
  if (content === undefined) return '';
  return content.sheets
    .flatMap((sheet) =>
      Object.values(sheet.cells)
        .map((cell) => cell.input ?? '')
        .filter((input) => input !== '' && !input.startsWith('=')),
    )
    .join(' · ');
}

/** How many characters of the body a summary's excerpt keeps. */
const EXCERPT_LENGTH = 140;

/** The body as plain text: markdown markers, link targets and code fences dropped, whitespace folded. */
export function excerptOf(body: string): string {
  const text = body
    .replace(/^```.*$/gm, '')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^\s{0,3}(?:#{1,6}\s+|>\s?|[-*+]\s+(?:\[[ xX]\]\s+)?|\d+\.\s+)/gm, '')
    .replace(/^\s*\|?\s*-{3,}.*$/gm, '')
    .replace(/[*_~`|]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return text.length <= EXCERPT_LENGTH ? text : `${text.slice(0, EXCERPT_LENGTH).trimEnd()}…`;
}

export function toDocumentSummary({
  id,
  title,
  body,
  createdAt,
  updatedAt,
  version,
  kind,
  sheet,
}: MarkdownDocument): DocumentSummary {
  if (kind === 'sheet') {
    return { id, title, excerpt: excerptOf(sheetText(sheet)), createdAt, updatedAt, version, kind };
  }
  return { id, title, excerpt: excerptOf(body), createdAt, updatedAt, version };
}

const collator = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true });

const COMPARE: Readonly<Record<DocumentSort, (a: MarkdownDocument, b: MarkdownDocument) => number>> = {
  updated: (a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id),
  created: (a, b) => b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id),
  title: (a, b) => collator.compare(a.title, b.title) || a.id.localeCompare(b.id),
};

/** What GET /v1/documents answers for `query` over `documents`: matches of `q`, in `sort` order. */
export function listDocuments(documents: Iterable<MarkdownDocument>, query: DocumentListQuery): DocumentList {
  const needle = query.q?.trim().toLocaleLowerCase() ?? '';
  const matches = [...documents].filter(
    (document) =>
      needle === '' ||
      document.title.toLocaleLowerCase().includes(needle) ||
      document.body.toLocaleLowerCase().includes(needle) ||
      sheetText(document.sheet).toLocaleLowerCase().includes(needle),
  );
  return { items: matches.sort(COMPARE[query.sort ?? 'updated']).map(toDocumentSummary) };
}

/** Errors the documents backend raises on its own (not scenario variants). */
export const documentErrors = {
  notFound: apiError('not_found', 'Document not found.', 'mock-req-not-found-document', false),
  /** An update made from an older version than the server's. */
  staleVersion: apiError(
    'conflict',
    'The document changed since this version: reload it, or send the change again with the current version.',
    'mock-req-conflict-document',
    false,
  ),
  /** A version this server never had (or no longer keeps). */
  versionNotFound: apiError('not_found', 'Document version not found.', 'mock-req-not-found-document-version', false),
  /** A spreadsheet request (assistSheet) for a markdown document. */
  notASheet: apiError('validation', 'This document is not a spreadsheet.', 'mock-req-not-a-sheet', false),
} as const;

const blank: MarkdownDocument = {
  id: 'doc-blank',
  title: '',
  body: '',
  createdAt: at(0),
  updatedAt: at(0),
  version: 1,
};

/** Everything a fresh backend holds: the markdown documents, and the spreadsheets when the app ships them. */
export function seedAllDocuments(): MarkdownDocument[] {
  return [...seedDocuments(), ...(CAPABILITIES.documents.spreadsheets ? seedSheetDocuments() : [])];
}

export function createDocumentsMocks() {
  const documents = seedAllDocuments();
  const first = documents[0] ?? blank;
  return {
    listDocuments: {
      populated: listDocuments(documents, {}),
      empty: { items: [] },
      error: apiError('unavailable', 'Documents are temporarily unavailable.', 'mock-req-list-documents', true),
      loading: { delayMs: 1_600 },
    } satisfies MockVariants<DocumentList>,
    getDocument: {
      populated: first,
      /** A document with nothing in it yet (its id is the requested one). */
      empty: blank,
      error: apiError('unavailable', 'The document is temporarily unavailable.', 'mock-req-get-document', true),
      loading: { delayMs: 1_600 },
    } satisfies MockVariants<MarkdownDocument>,
    createDocument: {
      success: blank,
      error: apiError('unavailable', 'Documents are temporarily unavailable.', 'mock-req-create-document', true),
    } satisfies MockMutationVariants<MarkdownDocument>,
    /** `?mock=updateDocument:errorOnce` makes the next save a version conflict (the conflict banner). */
    updateDocument: {
      success: first,
      error: documentErrors.staleVersion,
    } satisfies MockMutationVariants<MarkdownDocument>,
    deleteDocument: {
      success: { id: first.id },
      error: apiError('unavailable', 'Documents are temporarily unavailable.', 'mock-req-delete-document', true),
    } satisfies MockMutationVariants<DeleteDocumentResult>,
    /** A document as it was at one version (the chat canvas's version steps). */
    getDocumentVersion: {
      populated: first,
      /** A version with nothing in it (its id is the requested one). */
      empty: blank,
      error: apiError('unavailable', 'That version is temporarily unavailable.', 'mock-req-get-document-version', true),
      loading: { delayMs: 1_600 },
    } satisfies MockVariants<MarkdownDocument>,
    // Populated answers come from the store's history; these are the template and the other states.
    listDocumentVersions: {
      populated: { documentId: 'doc-template', items: [] },
      empty: { documentId: 'doc-template', items: [] },
      error: apiError(
        'unavailable',
        'The version history is temporarily unavailable.',
        'mock-req-list-document-versions',
        true,
      ),
      loading: { delayMs: 1_600 },
    } satisfies MockVariants<DocumentVersionList>,
    /** The assistant's help on a spreadsheet; populated answers come from the handler (it reads the request). */
    assistSheet: {
      success: { action: 'explainFormula', summary: '', steps: [] },
      error: apiError('unavailable', 'The assistant is temporarily unavailable.', 'mock-req-assist-sheet', true),
    } satisfies MockMutationVariants<SheetAssistResult>,
    // @gen:mock-variants
  };
}

/*
 * The mock's spreadsheet assistant (`assistSheet`, CAPABILITIES.documents.sheetAssist): deterministic answers a real
 * backend would get from a model, built with the same engine the client runs (src/lib/sheets).
 *  - explainFormula: the formula in words, from its parts (`describeFormula`).
 *  - fillColumn: the column's empty cells after its last example follow the examples: a formula is carried down
 *    (its relative references shift, as fill-down does), a number series continues, anything else repeats.
 *  - chartRange: a line chart when the first column reads like dates or periods, a donut for one series of a few
 *    parts, bars otherwise; titled after the series.
 */
const PERIOD = /^(?:\d{4}-\d{2}(?:-\d{2})?|q[1-4]|jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec|week|month|day)/i;

function fillColumn(inputs: readonly string[]): readonly string[] {
  // The header (row 0) never changes; examples are the filled cells under it.
  const examples = inputs
    .map((input, index) => ({ input, index }))
    .filter(({ input, index }) => index > 0 && input !== '');
  const last = examples.at(-1);
  if (last === undefined) return inputs;
  const out = [...inputs];
  const series = extendSeries(
    examples.map(({ input }) => input),
    inputs.length - 1 - last.index,
  );
  for (let index = last.index + 1, step = 0; index < inputs.length; index += 1, step += 1) {
    if (out[index] !== '') continue;
    if (last.input.startsWith('=')) out[index] = shiftFormula(last.input, index - last.index, 0);
    else out[index] = series?.[step] ?? last.input;
  }
  return out;
}

function chartFor(rows: readonly (readonly string[])[]): { type: 'bar' | 'line' | 'donut'; title: string } {
  const [header = [], ...body] = rows;
  const series = header.slice(1).filter((name) => name !== '');
  const periods = body.length > 0 && body.every((row) => PERIOD.test(row[0] ?? ''));
  const type = periods ? 'line' : series.length === 1 && body.length <= 6 ? 'donut' : 'bar';
  const title = series.length === 0 ? (header[0] ?? '') : series.join(' and ');
  return { type, title };
}

export function answerSheetAssist(request: SheetAssistRequest): SheetAssistResult {
  switch (request.action) {
    case 'explainFormula': {
      const { summary, steps } = describeFormula(request.formula);
      return { action: 'explainFormula', summary, steps };
    }
    case 'fillColumn':
      return { action: 'fillColumn', inputs: fillColumn(request.inputs) };
    case 'chartRange':
      return { action: 'chartRange', chart: chartFor(request.rows) };
  }
}
