/**
 * The documents' mock fragment: the backend's in-memory documents (`mock.documents`, ./document-store.ts), seeded
 * here from src/mocks/documents.mock.ts (it holds no data itself). Lists are searched and ordered on every request;
 * updates check the version (optimistic concurrency) and answer `conflict` for a stale one; every version is kept,
 * with who wrote it, for `listDocumentVersions` and `getDocumentVersion`. The chat canvas's replies create and edit documents in the same store (./canvas.ts).
 */
import type { Id, MarkdownDocument, documentsApi } from '../../contract/index.ts';
import { ApiFailure } from '../../errors.ts';
import {
  answerSheetAssist,
  blankSheetContent,
  documentErrors,
  listDocuments,
  seedAllDocuments,
  createDocumentsMocks,
} from '../../../mocks/documents.mock.ts';
import { resolvePlaceholders } from '../../../mocks/placeholders.ts';
import { logParamsOf } from '../backend.ts';
import type { MockFeature, MockFragment } from './context.ts';
import { DocumentStore } from './document-store.ts';

export const createDocumentsMock: MockFeature<typeof documentsApi> = (mock) => {
  const variants = mock.data.endpoints;
  const seededEmpty = mock.scenario.seedsEmpty('listDocuments');
  const { documents } = mock;
  if (!seededEmpty) {
    // Spreadsheets only when the app ships them (seedAllDocuments): with the switch off, no sheet reaches the list.
    for (const document of resolvePlaceholders(seedAllDocuments(), mock.placeholders)) documents.put(document);
  }

  const find = (documentId: Id): MarkdownDocument => {
    const document = documents.get(documentId);
    if (document === undefined) throw new ApiFailure(documentErrors.notFound.error);
    return document;
  };

  return {
    listDocuments: (params, ctx) =>
      mock.query('listDocuments', undefined, logParamsOf(params), ctx, variants.listDocuments, (mode) =>
        mode === 'empty' && !seededEmpty
          ? variants.listDocuments.empty
          : listDocuments(documents.values(), params.query),
      ),

    getDocument: (params, ctx) =>
      mock.query('getDocument', undefined, logParamsOf(params), ctx, variants.getDocument, (mode) => {
        const { documentId } = params.path;
        if (mode === 'empty' && documents.get(documentId) === undefined) {
          return { ...variants.getDocument.empty, id: documentId };
        }
        return find(documentId);
      }),

    createDocument: ({ body }, ctx) =>
      mock.mutation('createDocument', null, ctx, variants.createDocument, () => {
        const now = mock.iso();
        const sheet = body.kind === 'sheet' ? { kind: 'sheet' as const, sheet: body.sheet ?? blankSheetContent() } : {};
        const document: MarkdownDocument = {
          id: mock.newId(),
          title: body.title,
          body: body.kind === 'sheet' ? '' : body.body,
          createdAt: now,
          updatedAt: now,
          version: 1,
          ...sheet,
        };
        documents.put(document);
        return document;
      }),

    updateDocument: (params, ctx) =>
      mock.mutation('updateDocument', logParamsOf(params), ctx, variants.updateDocument, () => {
        const current = find(params.path.documentId);
        const patch = params.body;
        if (patch.version !== current.version) throw new ApiFailure(documentErrors.staleVersion.error);
        const next: MarkdownDocument = {
          ...current,
          ...(patch.title === undefined ? {} : { title: patch.title }),
          ...(patch.body === undefined ? {} : { body: patch.body }),
          ...(patch.sheet === undefined || current.kind !== 'sheet' ? {} : { sheet: patch.sheet }),
          updatedAt: mock.iso(),
          version: current.version + 1,
        };
        documents.put(next);
        return next;
      }),

    deleteDocument: (params, ctx) =>
      mock.mutation('deleteDocument', logParamsOf(params), ctx, variants.deleteDocument, () => {
        const { documentId } = params.path;
        find(documentId);
        documents.delete(documentId);
        return { id: documentId };
      }),

    getDocumentVersion: (params, ctx) =>
      mock.query('getDocumentVersion', undefined, logParamsOf(params), ctx, variants.getDocumentVersion, (mode) => {
        const { documentId, version } = params.path;
        if (mode === 'empty') return { ...variants.getDocumentVersion.empty, id: documentId };
        find(documentId);
        const found = documents.version(documentId, Number(version));
        if (found === undefined) throw new ApiFailure(documentErrors.versionNotFound.error);
        return found;
      }),

    listDocumentVersions: (params, ctx) =>
      mock.query('listDocumentVersions', undefined, logParamsOf(params), ctx, variants.listDocumentVersions, (mode) => {
        const { documentId } = params.path;
        if (mode === 'empty') return { ...variants.listDocumentVersions.empty, documentId };
        find(documentId);
        return { documentId, items: documents.history(documentId) };
      }),
    assistSheet: (params, ctx) =>
      mock.mutation('assistSheet', logParamsOf(params), ctx, variants.assistSheet, () => {
        const document = find(params.path.documentId);
        if (document.kind !== 'sheet') throw new ApiFailure(documentErrors.notASheet.error);
        return answerSheetAssist(params.body);
      }),
    // @gen:handlers
  };
};

/** Documents's fragment for the mock backend's table (./fragments.ts): loaded on the first documents request. */
export const documentsMockFragment: MockFragment<typeof documentsApi> = {
  data: createDocumentsMocks,
  provides: () => ({ documents: new DocumentStore() }),
  handlers: createDocumentsMock,
};
