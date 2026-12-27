/**
 * Project folders (A1.21–A1.23; docs/architecture/project-folders.md): a project's folder layout, the writes its
 * sessions made outside it (each with the reason given, or why it was refused), and the stray files sessions left
 * outside every project folder, with "move to project" and "delete". Paths are shown as data, never followed: a
 * stray's path is the file the session left, and only that file is ever moved or deleted.
 *
 * Who may: reading the board needs the project; moving or deleting a stray, and saying who may write outside, need
 * the right to change the project. Moving into another project needs the right to change that one too.
 */
import type { PermissionMode } from '../../../packages/tool-host/src/protocol/index.ts';
import type { CodeProject, CodeSession, CodeToolHostKind } from './code.ts';
import type { Id, IsoTimestamp } from './common.ts';
import { defineApi, endpoint, type RequestOptions } from './define.ts';

export const PROJECT_LAYOUT_KINDS = ['repository', 'plan', 'note', 'artifact', 'output', 'scratch'] as const;
export type ProjectLayoutKind = (typeof PROJECT_LAYOUT_KINDS)[number];

export type ProjectFolderWriteOutcome = 'written' | 'failed' | 'refused_no_permission' | 'refused_no_reason';

/** A write outside the project folder: what, where, why, and whether it went through. */
export interface ProjectFolderWrite {
  readonly id: Id;
  readonly sessionId: Id;
  readonly userId: Id;
  /** The tool-host tool (`fs.write`, `fs.move`, …). */
  readonly tool: string;
  readonly path: string;
  /** The reason the session gave (`declare_outside_write`); null when it gave none. */
  readonly reason: string | null;
  readonly outcome: ProjectFolderWriteOutcome;
  readonly at: IsoTimestamp;
}

/** A file a session left outside every project folder. */
export interface ProjectFolderStray {
  readonly id: Id;
  readonly sessionId: Id;
  /** Who ran the session. */
  readonly userId: Id;
  readonly path: string;
  /** `watch`: it appeared in a watched folder (home, temp) while the session ran; `declared`: written there with a reason. */
  readonly via: 'watch' | 'declared';
  readonly reason: string | null;
  readonly sizeBytes: number;
  readonly seenAt: IsoTimestamp;
  /** Where it is: `hub` (this server's disk) or a machine's id. */
  readonly machine: string;
  /** Move and delete act on this server's own disk only; another machine's file is listed, not touched. */
  readonly actionable: boolean;
  /** The subfolder "move to project" files it under by default. */
  readonly suggestedKind: ProjectLayoutKind;
}

export interface ProjectFolderBoard {
  readonly projectId: Id;
  /** Each kind's folder, relative to the project folder. */
  readonly folders: Readonly<Record<ProjectLayoutKind, string>>;
  readonly scratchRetentionDays: number;
  /** The project's folder, relative to the projects root (null: the default place of a project from before L.14). */
  readonly folder: string | null;
  /** The person reading (who `setProjectOutsideWriter` names to change their own permission). */
  readonly viewerId: Id;
  /** Whether the person reading may write outside this project folder from its sessions. */
  readonly mayWriteOutside: boolean;
  /** Whether the person reading may change the project (move, delete, grant). */
  readonly canManage: boolean;
  /** Strays still where the session left them, newest first. */
  readonly strays: readonly ProjectFolderStray[];
  /** The newest writes outside (at most 50), newest first. */
  readonly writes: readonly ProjectFolderWrite[];
}

export interface MoveProjectFolderStrayRequest {
  /** The project to move it into; default the stray's own. */
  readonly targetProjectId?: Id | undefined;
  /** The subfolder; default the stray's `suggestedKind`. Scratch is not a destination. */
  readonly kind?: Exclude<ProjectLayoutKind, 'scratch'> | undefined;
}

export interface SetProjectOutsideWriterRequest {
  readonly allowed: boolean;
}

/**
 * A session with no project (P.20): it gets its own Scratch project, a personal project in the app's scratch area,
 * so every file it makes lands in a project folder.
 */
export interface StartScratchCodeSessionRequest {
  readonly title?: string;
  /** Default `ask`. */
  readonly permissionMode?: PermissionMode;
  readonly toolHost: CodeToolHostKind;
}

export interface ScratchCodeSession {
  readonly project: CodeProject;
  readonly session: CodeSession;
}

/** The person's Scratch projects (listed under "Scratch"), newest first. */
export interface ScratchProjectList {
  readonly projects: readonly CodeProject[];
}

/** Makes a Scratch project a real project: renamed, its folder moved to a project's place, files and history kept. */
export interface PromoteScratchProjectRequest {
  readonly name: string;
}

/** Renames the project's FOLDER (not the project): a readable folder for `name` beside the old one, files kept. */
export interface RenameProjectFolderRequest {
  readonly name: string;
}

// @gen:types

export const projectFoldersApi = defineApi({
  endpoints: {
    getProjectFolderBoard: endpoint.get('/v1/code/projects/:projectId/folder').returns<ProjectFolderBoard>(),
    moveProjectFolderStray: endpoint
      .post('/v1/code/projects/:projectId/folder/strays/:strayId/move')
      .body<MoveProjectFolderStrayRequest>()
      .returns<ProjectFolderBoard>(),
    deleteProjectFolderStray: endpoint
      .delete('/v1/code/projects/:projectId/folder/strays/:strayId')
      .returns<ProjectFolderBoard>(),
    setProjectOutsideWriter: endpoint
      .put('/v1/code/projects/:projectId/folder/outside-writers/:userId')
      .body<SetProjectOutsideWriterRequest>()
      .returns<ProjectFolderBoard>(),
    startScratchCodeSession: endpoint
      .post('/v1/code/scratch/sessions')
      .body<StartScratchCodeSessionRequest>()
      .returns<ScratchCodeSession>(),
    listScratchProjects: endpoint.get('/v1/code/scratch/projects').returns<ScratchProjectList>(),
    promoteScratchProject: endpoint
      .post('/v1/code/projects/:projectId/promote')
      .body<PromoteScratchProjectRequest>()
      .returns<CodeProject>(),
    renameProjectFolder: endpoint
      .post('/v1/code/projects/:projectId/folder/rename')
      .body<RenameProjectFolderRequest>()
      .returns<ProjectFolderBoard>(),
    // @gen:endpoints
  },
  client: ({ request }) => ({
    /** The project's layout, its writes outside and its stray files. */
    getProjectFolderBoard: (projectId: Id, options?: RequestOptions) =>
      request('getProjectFolderBoard', { path: { projectId } }, options),
    /** Moves a stray file into a project's folder, in the subfolder for its kind. */
    moveProjectFolderStray: (
      projectId: Id,
      strayId: Id,
      body: MoveProjectFolderStrayRequest,
      options?: RequestOptions,
    ) => request('moveProjectFolderStray', { path: { projectId, strayId }, body }, options),
    /** Deletes a stray file (only the file the session left). */
    deleteProjectFolderStray: (projectId: Id, strayId: Id, options?: RequestOptions) =>
      request('deleteProjectFolderStray', { path: { projectId, strayId } }, options),
    /** Lets a person write outside this project's folder from its sessions (with a reason each time), or stops it. */
    setProjectOutsideWriter: (
      projectId: Id,
      userId: Id,
      body: SetProjectOutsideWriterRequest,
      options?: RequestOptions,
    ) => request('setProjectOutsideWriter', { path: { projectId, userId }, body }, options),
    /** Starts a session with no project: it gets a new Scratch project (P.20). */
    startScratchCodeSession: (body: StartScratchCodeSessionRequest, options?: RequestOptions) =>
      request('startScratchCodeSession', { body }, options),
    /** The person's Scratch projects. */
    listScratchProjects: (options?: RequestOptions) => request('listScratchProjects', {}, options),
    /** Promotes a Scratch project into a real project, keeping its files and history. */
    promoteScratchProject: (projectId: Id, body: PromoteScratchProjectRequest, options?: RequestOptions) =>
      request('promoteScratchProject', { path: { projectId }, body }, options),
    /** Renames the project's folder (refused while a session of the project answers); the files stay. */
    renameProjectFolder: (projectId: Id, body: RenameProjectFolderRequest, options?: RequestOptions) =>
      request('renameProjectFolder', { path: { projectId }, body }, options),
    // @gen:client
  }),
});
