/**
 * Project memory documents over the API (A2b.2; DESIGN § Long-horizon › Additions 2): each project keeps an
 * agent-maintained brief, plan, decision log and "where I left off" handoff, updated at milestones and at every
 * session end, so a long project picks up where it stopped. A person reads and edits them in the Code tab.
 *
 *  - Versioned: every write (the agent's or a person's) is a new version; old versions stay readable. A person's save
 *    names the version it was edited from (`baseVersion`); a newer one answers `conflict` and changes nothing.
 *  - Seen through the memory visibility filter: a project's documents are visible to exactly the people who reach
 *    that project's memory notes. A project the caller cannot see answers `not_found`, and its documents never appear
 *    in a list, a recall or a count.
 */
import type { Id, IsoTimestamp } from './common.ts';
import { defineApi, endpoint, type RequestOptions } from './define.ts';

export type ProjectDocumentKind = 'brief' | 'plan' | 'decisions' | 'handoff';

export const PROJECT_DOCUMENT_KINDS = [
  'brief',
  'plan',
  'decisions',
  'handoff',
] as const satisfies readonly ProjectDocumentKind[];

export interface ProjectDocumentVersionInfo {
  readonly version: number;
  /** `agent`: written by a session (its id in `sessionId`); `person`: edited in the Code tab. */
  readonly authorKind: 'agent' | 'person';
  readonly authorId: Id | null;
  readonly sessionId: Id | null;
  readonly createdAt: IsoTimestamp;
}

export interface ProjectDocumentSummary {
  readonly kind: ProjectDocumentKind;
  /** Null: not written yet. */
  readonly current: ProjectDocumentVersionInfo | null;
  /** The first lines of the current version (empty when not written). */
  readonly excerpt: string;
}

export interface ProjectDocuments {
  readonly projectId: Id;
  /** One per kind, in PROJECT_DOCUMENT_KINDS order. */
  readonly documents: readonly ProjectDocumentSummary[];
  readonly canEdit: boolean;
}

export interface ProjectDocumentVersion extends ProjectDocumentVersionInfo {
  readonly body: string;
}

export interface ProjectDocumentDetail {
  readonly projectId: Id;
  readonly kind: ProjectDocumentKind;
  readonly current: ProjectDocumentVersion | null;
  /** Every version, newest first (without their text: `getCodeProjectDocumentVersion` reads one). */
  readonly versions: readonly ProjectDocumentVersionInfo[];
  readonly canEdit: boolean;
}

export interface UpdateProjectDocumentRequest {
  readonly body: string;
  readonly baseVersion: number | null;
}

export const projectDocumentsApi = defineApi({
  endpoints: {
    listCodeProjectDocuments: endpoint.get('/v1/code/projects/:projectId/documents').returns<ProjectDocuments>(),
    getCodeProjectDocument: endpoint
      .get('/v1/code/projects/:projectId/documents/:kind')
      .returns<ProjectDocumentDetail>(),
    getCodeProjectDocumentVersion: endpoint
      .get('/v1/code/projects/:projectId/documents/:kind/versions/:version')
      .returns<ProjectDocumentVersion>(),
    updateCodeProjectDocument: endpoint
      .put('/v1/code/projects/:projectId/documents/:kind')
      .body<UpdateProjectDocumentRequest>()
      .returns<ProjectDocumentDetail>(),
    // @gen:endpoints
  },
  client: ({ request }) => ({
    listCodeProjectDocuments: (projectId: Id, options?: RequestOptions) =>
      request('listCodeProjectDocuments', { path: { projectId } }, options),
    getCodeProjectDocument: (projectId: Id, kind: ProjectDocumentKind, options?: RequestOptions) =>
      request('getCodeProjectDocument', { path: { projectId, kind } }, options),
    getCodeProjectDocumentVersion: (
      projectId: Id,
      kind: ProjectDocumentKind,
      version: number,
      options?: RequestOptions,
    ) => request('getCodeProjectDocumentVersion', { path: { projectId, kind, version: String(version) } }, options),
    /** A person's edit: a new version; `conflict` when a newer one exists than `baseVersion`. */
    updateCodeProjectDocument: (
      projectId: Id,
      kind: ProjectDocumentKind,
      body: UpdateProjectDocumentRequest,
      options?: RequestOptions,
    ) => request('updateCodeProjectDocument', { path: { projectId, kind }, body }, options),
    // @gen:client
  }),
});
