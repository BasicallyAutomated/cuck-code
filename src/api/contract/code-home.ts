/**
 * The Code tab's home (2026-11-29, then): what each project card shows at a glance, the person's folders of projects, and
 * their pins of every kind.
 *
 * Words: a FOLDER in the UI is a PROJECT GROUP here (`CodeProjectGroup`), never a project's folder on disk
 * (./project-folders.ts). Folders are the person's own: each person organises their own view of the projects they can
 * see (the same scope as pins), one level deep, a project in at most one of them. A project outside every folder is
 * at the top level. Deleting a folder puts its projects back at the top level; it never deletes a project.
 *
 * Pins: a pin is a session (a chat or a project's session: `CodeSession.pinnedAt`, set with `updateCodeSession`), a
 * project or a folder (`setCodePin`). `listCodePins` lists them all, the newest pin first. A client skips a pin of a
 * kind it does not know (a newer server) and the server leaves out a pin whose target is gone, so one stale pin never
 * fails the list.
 */
import type { CodeProject, CodeSession } from './code.ts';
import type { Id, IsoTimestamp } from './common.ts';
import { defineApi, endpoint, type RequestOptions } from './define.ts';

/** A folder's name: trimmed, 1 to this many characters, unique for the person (case does not count). */
export const CODE_PROJECT_GROUP_NAME_MAX = 80;
/** What two folder names are compared by ("Client work" and "client work " are one name): the server and the mock. */
export const codeProjectGroupNameKey = (name: string): string => name.trim().toLowerCase();
/** A person has at most this many folders. */
export const CODE_PROJECT_GROUPS_MAX = 200;
/** `listCodePins` lists at most this many pins (every kind together). */
export const CODE_PINS_MAX = 150;

/** One folder of projects ("Client work"): the person's own. */
export interface CodeProjectGroup {
  readonly id: Id;
  readonly name: string;
  /** The projects in it that the person can see (a project they can no longer see is left out). */
  readonly projectIds: readonly Id[];
  /** When the person pinned the folder, or null. */
  readonly pinnedAt: IsoTimestamp | null;
  readonly createdAt: IsoTimestamp;
  readonly updatedAt: IsoTimestamp;
}

/** `GET /v1/code/project-groups`: the person's folders, by name. */
export interface CodeProjectGroupList {
  readonly groups: readonly CodeProjectGroup[];
}

/** `POST /v1/code/project-groups`: a new folder, with the projects to move into it now (Move to folder… › New folder). */
export interface CreateCodeProjectGroupRequest {
  readonly name: string;
  /** Moved into the new folder (out of any other). Default: none. */
  readonly projectIds?: readonly Id[];
}

/** `PATCH /v1/code/project-groups/:groupId`: rename. */
export interface UpdateCodeProjectGroupRequest {
  readonly name: string;
}

/** `PUT /v1/code/project-placements/:projectId`: the folder the project is in for the person, or null (top level). */
export interface PlaceCodeProjectRequest {
  readonly groupId: Id | null;
}

/**
 * What a project card says at a glance, read from the sessions' rows (never their messages): the person's own
 * sessions in the project. `lastActivityAt` is the newest change of any of them (null: none yet).
 */
export interface CodeProjectActivity {
  readonly projectId: Id;
  readonly lastActivityAt: IsoTimestamp | null;
  /** Open sessions (not closed). */
  readonly sessions: number;
  /** Sessions whose turn runs now and needs nobody. */
  readonly running: number;
  /** Sessions waiting on the person (a card, an edit to review, a question). */
  readonly waiting: number;
}

/** `GET /v1/code/project-activity`: one entry per project the person can see that has sessions of theirs. */
export interface CodeProjectActivityList {
  readonly projects: readonly CodeProjectActivity[];
}

/** What a pin can be. */
export type CodePinKind = 'session' | 'project' | 'group';
export const CODE_PIN_KINDS = ['session', 'project', 'group'] as const satisfies readonly CodePinKind[];

/** The kinds `setCodePin` pins (a session is pinned on the session: `updateCodeSession { pinned }`). */
export type CodePinTargetKind = Exclude<CodePinKind, 'session'>;
export const CODE_PIN_TARGET_KINDS = ['project', 'group'] as const satisfies readonly CodePinTargetKind[];

/** A pinned session: a chat (`session.projectless`, `projectName` null) or a project's session. */
export interface CodeSessionPin {
  readonly kind: 'session';
  readonly pinnedAt: IsoTimestamp;
  readonly session: CodeSession;
  readonly projectName: string | null;
}

/** A pinned project. */
export interface CodeProjectPin {
  readonly kind: 'project';
  readonly pinnedAt: IsoTimestamp;
  readonly project: CodeProject;
}

/** A pinned folder. */
export interface CodeProjectGroupPin {
  readonly kind: 'group';
  readonly pinnedAt: IsoTimestamp;
  readonly group: CodeProjectGroup;
}

export type CodePin = CodeSessionPin | CodeProjectPin | CodeProjectGroupPin;

/** `GET /v1/code/pins`: every pin of the person, the newest first (at most `CODE_PINS_MAX`). */
export interface CodePinList {
  readonly pins: readonly CodePin[];
}

/** `PUT /v1/code/pins`: pin or unpin a project or a folder. Pinning a pinned one keeps its time. */
export interface SetCodePinRequest {
  readonly kind: CodePinTargetKind;
  readonly targetId: Id;
  readonly pinned: boolean;
}

export interface CodePinState {
  readonly kind: CodePinTargetKind;
  readonly targetId: Id;
  readonly pinnedAt: IsoTimestamp | null;
}

// @gen:types

export const codeHomeApi = defineApi({
  endpoints: {
    listCodeProjectGroups: endpoint.get('/v1/code/project-groups').returns<CodeProjectGroupList>(),
    createCodeProjectGroup: endpoint
      .post('/v1/code/project-groups')
      .body<CreateCodeProjectGroupRequest>()
      .returns<CodeProjectGroup>(),
    updateCodeProjectGroup: endpoint
      .patch('/v1/code/project-groups/:groupId')
      .body<UpdateCodeProjectGroupRequest>()
      .returns<CodeProjectGroup>(),
    /** Its projects go back to the top level (none is deleted); answers the folders after. */
    deleteCodeProjectGroup: endpoint.delete('/v1/code/project-groups/:groupId').returns<CodeProjectGroupList>(),
    /** Moves a project into a folder or back to the top level (for this person); answers the folders after. */
    placeCodeProject: endpoint
      .put('/v1/code/project-placements/:projectId')
      .body<PlaceCodeProjectRequest>()
      .returns<CodeProjectGroupList>(),
    listCodeProjectActivity: endpoint.get('/v1/code/project-activity').returns<CodeProjectActivityList>(),
    listCodePins: endpoint.get('/v1/code/pins').returns<CodePinList>(),
    setCodePin: endpoint.put('/v1/code/pins').body<SetCodePinRequest>().returns<CodePinState>(),
    // @gen:endpoints
  },
  client: ({ request }) => ({
    /** The person's folders of projects, by name, each with its projects' ids. */
    listCodeProjectGroups: (options?: RequestOptions) => request('listCodeProjectGroups', {}, options),
    /** A new folder (optionally with projects moved into it). */
    createCodeProjectGroup: (body: CreateCodeProjectGroupRequest, options?: RequestOptions) =>
      request('createCodeProjectGroup', { body }, options),
    /** Renames a folder. */
    updateCodeProjectGroup: (groupId: Id, body: UpdateCodeProjectGroupRequest, options?: RequestOptions) =>
      request('updateCodeProjectGroup', { path: { groupId }, body }, options),
    /** Deletes a folder: its projects go back to the top level. */
    deleteCodeProjectGroup: (groupId: Id, options?: RequestOptions) =>
      request('deleteCodeProjectGroup', { path: { groupId } }, options),
    /** Puts a project in a folder, or back at the top level (`groupId: null`). */
    placeCodeProject: (projectId: Id, body: PlaceCodeProjectRequest, options?: RequestOptions) =>
      request('placeCodeProject', { path: { projectId }, body }, options),
    /** What each project card shows at a glance: last activity, running and waiting sessions. */
    listCodeProjectActivity: (options?: RequestOptions) => request('listCodeProjectActivity', {}, options),
    /** Every pin (sessions, projects, folders), the newest first. */
    listCodePins: (options?: RequestOptions) => request('listCodePins', {}, options),
    /** Pins or unpins a project or a folder. */
    setCodePin: (body: SetCodePinRequest, options?: RequestOptions) => request('setCodePin', { body }, options),
    // @gen:client
  }),
});
