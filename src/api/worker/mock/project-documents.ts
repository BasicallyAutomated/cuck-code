/**
 * The Documents panel's mock fragment: serves the variants in src/mocks/project-documents.mock.ts and keeps each
 * edit, so the panel reads it back: a save is a new version written by the person (a stale `baseVersion` is refused
 * with the variant's conflict), and the list's excerpt follows.
 */
import {
  PROJECT_DOCUMENT_KINDS,
  type ProjectDocumentDetail,
  type ProjectDocumentKind,
  type ProjectDocuments,
  type projectDocumentsApi,
} from '../../contract/index.ts';
import { codeApi } from '../../contract/code.ts';
import { createProjectDocumentsMocks, MOCK_DOCUMENT_EDITOR } from '../../../mocks/project-documents.mock.ts';
import { ApiFailure } from '../../errors.ts';
import type { MockFeature, MockFragment } from './context.ts';

export const createProjectDocumentsMock: MockFeature<typeof projectDocumentsApi> = (mock) => {
  const data = mock.data.endpoints;
  const edited = new Map<ProjectDocumentKind, ProjectDocumentDetail>();
  const detail = (projectId: string, kind: ProjectDocumentKind): ProjectDocumentDetail => {
    mock.code?.requireProject(projectId);
    const kept = edited.get(kind);
    if (kept !== undefined) return kept;
    const sample = data.getCodeProjectDocument.populated;
    if (kind === sample.kind) return { ...sample, projectId };
    const summary = data.listCodeProjectDocuments.populated.documents.find((doc) => doc.kind === kind);
    if (summary?.current == null) return { projectId, kind, current: null, versions: [], canEdit: true };
    return {
      projectId,
      kind,
      current: { ...summary.current, body: summary.excerpt },
      versions: [summary.current],
      canEdit: true,
    };
  };
  const list = (projectId: string, base: ProjectDocuments): ProjectDocuments => {
    mock.code?.requireProject(projectId);
    return {
      ...base,
      projectId,
      documents: base.documents.map((doc) => {
        const kept = edited.get(doc.kind);
        if (kept?.current == null) return doc;
        const { body, ...info } = kept.current;
        return { kind: doc.kind, current: info, excerpt: body.split('\n').slice(0, 3).join('\n') };
      }),
    };
  };
  return {
    listCodeProjectDocuments: ({ path }, ctx) => {
      const variants = data.listCodeProjectDocuments;
      return mock.query('listCodeProjectDocuments', path.projectId, null, ctx, variants, (mode) =>
        list(path.projectId, mode === 'empty' ? variants.empty : variants.populated),
      );
    },
    getCodeProjectDocument: ({ path }, ctx) => {
      const variants = data.getCodeProjectDocument;
      const kind = path.kind as ProjectDocumentKind;
      if (!PROJECT_DOCUMENT_KINDS.includes(kind)) return Promise.reject(new ApiFailure(variants.error.error));
      return mock.query('getCodeProjectDocument', `${path.projectId}:${kind}`, null, ctx, variants, (mode) => {
        const found = detail(path.projectId, kind);
        return mode === 'empty' && !edited.has(kind) ? { ...variants.empty, projectId: path.projectId, kind } : found;
      });
    },
    getCodeProjectDocumentVersion: ({ path }, ctx) => {
      const variants = data.getCodeProjectDocumentVersion;
      return mock.query('getCodeProjectDocumentVersion', path.kind, null, ctx, variants, () => {
        const found = detail(path.projectId, path.kind as ProjectDocumentKind).current;
        if (found === null || String(found.version) !== path.version) throw new ApiFailure(variants.error.error);
        return found;
      });
    },
    updateCodeProjectDocument: ({ path, body }, ctx) => {
      const variants = data.updateCodeProjectDocument;
      const kind = path.kind as ProjectDocumentKind;
      return mock.mutation('updateCodeProjectDocument', null, ctx, variants, () => {
        const before = detail(path.projectId, kind);
        if (body.baseVersion !== (before.current?.version ?? null)) throw new ApiFailure(variants.error.error);
        const version = (before.current?.version ?? 0) + 1;
        const info = {
          version,
          authorKind: 'person' as const,
          authorId: MOCK_DOCUMENT_EDITOR,
          sessionId: null,
          createdAt: mock.iso(),
        };
        const next: ProjectDocumentDetail = {
          ...before,
          current: { ...info, body: body.body },
          versions: [info, ...before.versions],
        };
        edited.set(kind, next);
        return next;
      });
    },
    // @gen:handlers
  };
};

/** The Documents panel's fragment for the mock backend's table (./fragments.ts): loaded on its first request. */
export const projectDocumentsMockFragment: MockFragment<typeof projectDocumentsApi> = {
  needs: [codeApi],
  data: createProjectDocumentsMocks,
  handlers: createProjectDocumentsMock,
};
