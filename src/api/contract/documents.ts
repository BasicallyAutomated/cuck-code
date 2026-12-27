/**
 * The documents feature's API: markdown documents a person writes and keeps (notes, specs, meeting summaries).
 *
 * Optimistic concurrency: every document carries a `version` that the server increments on each change. An update
 * sends the version it was edited from; when the server's is newer, it answers `conflict` (409) and changes
 * nothing. The client then reloads the server's copy, or overwrites it by sending its text again with the newer
 * version. The server keeps every version: `listDocumentVersions` lists them (who wrote each), and
 * `getDocumentVersion` answers the document as it was at one of them.
 *
 * Shared beyond the Documents tab: the chat canvas (src/features/chat/canvas) creates, reads and saves documents
 * through this API, so `pnpm feature:remove documents` keeps it while chat still calls it.
 */
import type { Id, IsoTimestamp } from './common.ts';
import type { DocumentPartAction } from './messages.ts';
import type { SheetContent } from './sheet.ts';
import { defineApi, endpoint, type RequestOptions } from './define.ts';

/**
 * What a document is: markdown text (`body`, the default: an absent `kind` means markdown, so a backend that knows
 * only markdown documents stays valid) or a spreadsheet (`sheet`, CAPABILITIES.documents.spreadsheets; its
 * `body` stays empty). The documents feature picks the editor and the list icon by kind
 * (src/features/documents/kinds.ts).
 */
export type DocumentKind = 'markdown' | 'sheet';

/** How the list is ordered: last edited first (default), title A–Z, or newest first. */
export type DocumentSort = 'updated' | 'title' | 'created';

/** GET /v1/documents query. Both are optional: no `q` lists every document. */
export interface DocumentListQuery {
  /** Case-insensitive match against the title and the body. */
  readonly q?: string;
  readonly sort?: DocumentSort;
}

/** One row of the document list: no body, a short plain-text excerpt instead. */
export interface DocumentSummary {
  readonly id: Id;
  /** May be empty: the UI shows its own "Untitled" placeholder. */
  readonly title: string;
  /** The first words of the body, markdown syntax stripped. */
  readonly excerpt: string;
  readonly createdAt: IsoTimestamp;
  readonly updatedAt: IsoTimestamp;
  readonly version: number;
  /** Absent = `markdown`. */
  readonly kind?: DocumentKind;
}

/** What GET /v1/documents answers: every matching document, in the requested order (not paged). */
export interface DocumentList {
  readonly items: readonly DocumentSummary[];
}

/** A whole document. */
export interface MarkdownDocument {
  readonly id: Id;
  readonly title: string;
  /** Markdown source. */
  readonly body: string;
  readonly createdAt: IsoTimestamp;
  readonly updatedAt: IsoTimestamp;
  /** Increments on every change; send it back with an update (see the module comment). */
  readonly version: number;
  /** Absent = `markdown`. */
  readonly kind?: DocumentKind;
  /** A spreadsheet's content (`kind: 'sheet'` only). */
  readonly sheet?: SheetContent;
}

/** POST /v1/documents. Both may be empty (a blank new document). */
export interface CreateDocumentRequest {
  readonly title: string;
  readonly body: string;
  /** Absent = `markdown`. A `sheet` starts from `sheet` (or one empty sheet when it is absent). */
  readonly kind?: DocumentKind;
  readonly sheet?: SheetContent;
}

/** PATCH /v1/documents/:documentId. Omitted fields stay as they are. */
export interface UpdateDocumentRequest {
  readonly title?: string;
  readonly body?: string;
  /** A spreadsheet's whole content (it replaces the stored one; `kind: 'sheet'` only). */
  readonly sheet?: SheetContent;
  /** The version this change was made from; a newer one on the server answers `conflict`. */
  readonly version: number;
}

/** What DELETE /v1/documents/:documentId answers. */
export interface DeleteDocumentResult {
  readonly id: Id;
}

/** Who wrote a version: the person (an edit, an autosave) or the assistant (a chat reply's draft or edit). */
export type DocumentVersionAuthor = 'user' | 'assistant';

/** One version of a document, without its text (`getDocumentVersion` answers that). */
export interface DocumentVersionSummary {
  readonly version: number;
  readonly createdAt: IsoTimestamp;
  readonly author: DocumentVersionAuthor;
  /** The assistant's versions only: whether its reply wrote the document or changed it. */
  readonly action?: DocumentPartAction;
  /** The assistant's versions only: what the reply did ("A launch plan in five sections"). */
  readonly summary?: string;
}

/** GET /v1/documents/:documentId/versions: every version the server keeps, oldest first (not paged). */
export interface DocumentVersionList {
  readonly documentId: Id;
  readonly items: readonly DocumentVersionSummary[];
}

/**
 * POST /v1/documents/:documentId/assist: the assistant's help on a spreadsheet (CAPABILITIES.documents.sheetAssist).
 * The client sends what the assistant needs to see (the cells as displayed), the server answers a suggestion; the
 * person applies it (nothing is written to the document by this call).
 *  - `explainFormula`: a formula in words.
 *  - `fillColumn`: inputs for the empty cells of a column, from its header and the rows' other values.
 *  - `chartRange`: the chart that suits a range (type and title).
 */
export type SheetAssistRequest =
  | {
      readonly action: 'explainFormula';
      readonly sheetId: Id;
      /** The cell's A1 address on its sheet. */
      readonly cell: string;
      /** The formula as typed ("=SUM(B2:B9)"). */
      readonly formula: string;
    }
  | {
      readonly action: 'fillColumn';
      readonly sheetId: Id;
      /** The column to fill (0 is A). */
      readonly column: number;
      /** The table's rows as displayed, its header row first; each row lists every column from A. */
      readonly rows: readonly (readonly string[])[];
      /** The column's inputs as typed, aligned with `rows` (formulas keep their `=`). */
      readonly inputs: readonly string[];
    }
  | {
      readonly action: 'chartRange';
      readonly sheetId: Id;
      /** The A1 range ("A1:C7"). */
      readonly range: string;
      /** The range's cells as displayed, its first row the series names. */
      readonly rows: readonly (readonly string[])[];
    };

export type SheetAssistResult =
  | {
      readonly action: 'explainFormula';
      /** One sentence: what the formula answers. */
      readonly summary: string;
      /** How it gets there, one line per part. */
      readonly steps: readonly string[];
    }
  | {
      readonly action: 'fillColumn';
      /** An input for every row of the request (header first); the client writes only the ones that were empty. */
      readonly inputs: readonly string[];
    }
  | {
      readonly action: 'chartRange';
      readonly chart: { readonly type: 'bar' | 'line' | 'donut'; readonly title: string };
    };

// @gen:types

export const documentsApi = defineApi({
  endpoints: {
    listDocuments: endpoint.get('/v1/documents').query<DocumentListQuery>().returns<DocumentList>(),
    getDocument: endpoint.get('/v1/documents/:documentId').returns<MarkdownDocument>(),
    createDocument: endpoint.post('/v1/documents').body<CreateDocumentRequest>().returns<MarkdownDocument>(),
    updateDocument: endpoint
      .patch('/v1/documents/:documentId')
      .body<UpdateDocumentRequest>()
      .returns<MarkdownDocument>(),
    deleteDocument: endpoint.delete('/v1/documents/:documentId').returns<DeleteDocumentResult>(),
    /** The document as it was at one version (the chat canvas steps through the assistant's versions). */
    getDocumentVersion: endpoint.get('/v1/documents/:documentId/versions/:version').returns<MarkdownDocument>(),
    /** Every version of a document, oldest first (the chat canvas steps through the assistant's). */
    listDocumentVersions: endpoint.get('/v1/documents/:documentId/versions').returns<DocumentVersionList>(),
    /** The assistant's help on a spreadsheet (CAPABILITIES.documents.sheetAssist): see SheetAssistRequest. */
    assistSheet: endpoint
      .post('/v1/documents/:documentId/assist')
      .body<SheetAssistRequest>()
      .returns<SheetAssistResult>(),
    // @gen:endpoints
  },
  client: ({ request }) => ({
    listDocuments: (query: DocumentListQuery = {}, options?: RequestOptions) =>
      request('listDocuments', { query }, options),
    getDocument: (documentId: Id, options?: RequestOptions) =>
      request('getDocument', { path: { documentId } }, options),
    createDocument: (body: CreateDocumentRequest, options?: RequestOptions) =>
      request('createDocument', { body }, options),
    updateDocument: (documentId: Id, body: UpdateDocumentRequest, options?: RequestOptions) =>
      request('updateDocument', { path: { documentId }, body }, options),
    deleteDocument: (documentId: Id, options?: RequestOptions) =>
      request('deleteDocument', { path: { documentId } }, options),
    getDocumentVersion: (documentId: Id, version: number, options?: RequestOptions) =>
      request('getDocumentVersion', { path: { documentId, version: String(version) } }, options),
    listDocumentVersions: (documentId: Id, options?: RequestOptions) =>
      request('listDocumentVersions', { path: { documentId } }, options),
    assistSheet: (documentId: Id, body: SheetAssistRequest, options?: RequestOptions) =>
      request('assistSheet', { path: { documentId }, body }, options),
    // @gen:client
  }),
});
