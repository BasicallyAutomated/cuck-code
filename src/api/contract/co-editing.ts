/**
 * Agents co-editing one file (A4g.9; docs/architecture/co-editing.md): a project's shared live copies as people see
 * them in the Code tab — who is on each file, the regions they hold, how far the copy is ahead of the disk, and the
 * typecheck and affected tests that ran after the last change. Read only for people; agents edit through their
 * co-edit tools (open_shared_file, claim_region, edit_shared, release_shared). Served by server/features/co-editing.
 *
 *  - Positions are characters of the shared copy (`start`, `end`); `startLine` / `endLine` are for reading only.
 *  - `writtenRevision < revision`: edits not on disk yet (a shared file reaches the disk only through its copy).
 *  - Who: whoever can see the project reads it.
 *
 * PEOPLE (A4g.10) edit the same copy beside the agents. A person joins by calling `syncCodeSharedFile` (join and
 * stay are one call, like presence's beat): the first answer carries the whole text, later ones the edits since the
 * revision the browser holds, the people with their cursors, the agents' claims and the last check. A person's edits
 * (`editCodeSharedFile`) are written against a revision and rebased by characters exactly like an agent's; they need no
 * claim of their own and are refused (`conflict`, `held`) inside an agent's. Everyone on a file is told a change
 * happened by `resource.changed` `code-coedit:<projectId>` (a hint: call sync again), never anyone off the file.
 * A person who stops calling in is gone after 30 s. Needs the project open to the caller (else `not_found`) and the
 * right to change its files (else `forbidden`).
 */
import type { Id, IsoTimestamp } from './common.ts';
import { defineApi, endpoint, type RequestOptions } from './define.ts';

export interface CodeSharedParticipant {
  /** The agent's session. */
  readonly agentId: Id;
  readonly name: string;
  readonly joinedAt: IsoTimestamp;
}

export interface CodeSharedClaim {
  readonly id: Id;
  readonly agentId: Id;
  readonly start: number;
  readonly end: number;
  readonly startLine: number;
  readonly endLine: number;
  readonly expiresAt: IsoTimestamp;
  /** What the agent said it is changing (may be empty). */
  readonly note: string;
}

/** `none`: no test reaches the file. */
export type CodeSharedCheckStatus = 'passed' | 'failed' | 'error' | 'none';

export interface CodeSharedCheckOutcome {
  readonly status: CodeSharedCheckStatus;
  /** The command's last output (capped by the server). */
  readonly output: string;
  readonly durationMs: number;
}

export interface CodeSharedCheck {
  /** The revision the checks ran on, and every revision this run answers. */
  readonly revision: number;
  readonly covers: readonly number[];
  readonly typecheck: CodeSharedCheckOutcome;
  /** `files`: the affected test files run; null: every test. */
  readonly tests: CodeSharedCheckOutcome & { readonly files: readonly string[] | null };
}

/** A person on a shared file; `cursor` is characters of the copy's current text (never lines). */
export interface CodeSharedPerson {
  readonly id: Id;
  readonly name: string;
  /** Which of the cursor colours this person has on this file (0–5; the browser draws it in `--cc-color-chart-<slot + 1>`). */
  readonly slot: number;
  readonly joinedAt: IsoTimestamp;
  readonly cursor: { readonly anchor: number; readonly head: number } | null;
}

export interface CodeSharedFile {
  readonly path: string;
  /** The feature the agents on it work on (the supervisor's share group). */
  readonly featureId: string;
  readonly revision: number;
  readonly writtenRevision: number;
  readonly lastCommit: string | null;
  /** A check is queued or running. */
  readonly checking: boolean;
  readonly participants: readonly CodeSharedParticipant[];
  /** The people editing it (A4g.10). */
  readonly people: readonly CodeSharedPerson[];
  readonly claims: readonly CodeSharedClaim[];
  readonly lastCheck: CodeSharedCheck | null;
}

export interface CodeSharedFileList {
  readonly data: readonly CodeSharedFile[];
}

/** One shared file with its text as it stands. */
export interface CodeSharedFileDetail extends CodeSharedFile {
  readonly text: string;
}

export interface CodeSharedFileQuery {
  readonly path: string;
}

/** One edit of the copy: the characters `[from, to)` become `insert`. */
export interface CodeSharedEdit {
  readonly from: number;
  readonly to: number;
  readonly insert: string;
}

/** An edit as the copy applied it, with the revision it made and who made it (a person's id or an agent's). */
export interface CodeSharedOp extends CodeSharedEdit {
  readonly revision: number;
  readonly author: string;
}

export interface CodeSharedSyncRequest {
  readonly path: string;
  /** The revision the browser holds; null: it holds none (the first call), and the answer carries the whole text. */
  readonly since: number | null;
  /** Where the caller's cursor is, as characters of `revision` (the text the browser held); null: unchanged. */
  readonly cursor: { readonly revision: number; readonly anchor: number; readonly head: number } | null;
}

export interface CodeSharedSync {
  readonly revision: number;
  readonly writtenRevision: number;
  /** The whole text: set when the browser sent no revision or one that can no longer be replayed. */
  readonly text: string | null;
  /** Every edit after `since`, oldest first, the caller's own included. */
  readonly ops: readonly CodeSharedOp[];
  /** The caller's id (an op's `author` and a person's `id` are the same space). */
  readonly you: string;
  readonly people: readonly CodeSharedPerson[];
  readonly agents: readonly CodeSharedParticipant[];
  readonly claims: readonly CodeSharedClaim[];
  readonly checking: boolean;
  readonly lastCheck: CodeSharedCheck | null;
}

export interface CodeSharedEditRequest {
  readonly path: string;
  /** The revision the edits were written against: disjoint ranges of that text, ascending. */
  readonly revision: number;
  readonly edits: readonly CodeSharedEdit[];
}

export interface CodeSharedEditResult {
  /** The copy's revision after the edits. */
  readonly revision: number;
  /** How many revisions the edits made (one per edit). */
  readonly applied: number;
}

export interface CodeSharedPathRequest {
  readonly path: string;
}

export interface CodeSharedWritten {
  /** The revision now on disk. */
  readonly revision: number;
}

export const coEditingApi = defineApi({
  endpoints: {
    listCodeSharedFiles: endpoint.get('/v1/code/projects/:projectId/shared-files').returns<CodeSharedFileList>(),
    getCodeSharedFile: endpoint
      .get('/v1/code/projects/:projectId/shared-files/file')
      .query<CodeSharedFileQuery>()
      .returns<CodeSharedFileDetail>(),
    syncCodeSharedFile: endpoint
      .post('/v1/code/projects/:projectId/shared-files/sync')
      .body<CodeSharedSyncRequest>()
      .returns<CodeSharedSync>(),
    editCodeSharedFile: endpoint
      .post('/v1/code/projects/:projectId/shared-files/edit')
      .body<CodeSharedEditRequest>()
      .returns<CodeSharedEditResult>(),
    leaveCodeSharedFile: endpoint
      .post('/v1/code/projects/:projectId/shared-files/leave')
      .body<CodeSharedPathRequest>()
      .returns<CodeSharedPathRequest>(),
    writeCodeSharedFile: endpoint
      .post('/v1/code/projects/:projectId/shared-files/write')
      .body<CodeSharedPathRequest>()
      .returns<CodeSharedWritten>(),
    // @gen:endpoints
  },
  client: ({ request }) => ({
    /** Every file of the project agents share now, by path. */
    listCodeSharedFiles: (projectId: Id, options?: RequestOptions) =>
      request('listCodeSharedFiles', { path: { projectId } }, options),
    /** One shared file and its text; `not_found` when nobody shares it. */
    getCodeSharedFile: (projectId: Id, query: CodeSharedFileQuery, options?: RequestOptions) =>
      request('getCodeSharedFile', { path: { projectId }, query }, options),
    /** Joins the file (or stays), says where the cursor is and reads what changed since `body.since`. */
    syncCodeSharedFile: (projectId: Id, body: CodeSharedSyncRequest, options?: RequestOptions) =>
      request('syncCodeSharedFile', { path: { projectId }, body }, options),
    /** The caller's edits of the shared copy, written against `body.revision`. */
    editCodeSharedFile: (projectId: Id, body: CodeSharedEditRequest, options?: RequestOptions) =>
      request('editCodeSharedFile', { path: { projectId }, body }, options),
    /** Leaves the file at once (the others stop seeing the caller). */
    leaveCodeSharedFile: (projectId: Id, body: CodeSharedPathRequest, options?: RequestOptions) =>
      request('leaveCodeSharedFile', { path: { projectId }, body }, options),
    /** Saves the shared copy to the disk (its one disk write). */
    writeCodeSharedFile: (projectId: Id, body: CodeSharedPathRequest, options?: RequestOptions) =>
      request('writeCodeSharedFile', { path: { projectId }, body }, options),
    // @gen:client
  }),
});
