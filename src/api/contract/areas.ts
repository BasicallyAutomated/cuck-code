/**
 * Project areas (decided 2026-11-21): a monorepo such as AutoHUB stays ONE project, and each of its
 * sub-projects (`plugins/<game>`, `apps/*`, `packages/*`) is an AREA of it: a root-relative folder with its own memory
 * scope (`SharedMemory.area`, ./memory.ts) and its own instructions (the folder's CLAUDE.md / AGENTS.md, loaded when
 * work enters it, ancestors walked to the root, as Claude Code does). A session's focus folder
 * (`CodeSession.focusPath`, ./code.ts) is its primary area.
 *
 * The runtime's shapes are packages/agent-runtime/src/areas (`AreaSuggestion`, `detectAreas`, `areaForPath`);
 * tests/unit/agent-runtime/areas.test.ts pins the unions here to them. The endpoints are served by
 * server/features/code/areas (list with a first detection, detect again, add by hand, confirm / ignore / rename,
 * promote to a project linked in place); a project the caller cannot see is `not_found`, and changing an area needs
 * the right to work on the project.
 *
 * Rules every implementation keeps:
 *  - `path` is root-relative POSIX (`plugins/tabletop`): no leading or trailing slash, no `.` or `..` segment, no
 *    backslash, never empty. It is unique per project.
 *  - Areas do not nest when detected (a plugin's own `web/package.json` stays inside the plugin's area). When a person
 *    confirms nested areas by hand, a path belongs to the innermost confirmed one (`areaForPath`).
 *  - Only `confirmed` areas scope anything (memory, instructions, focus). `suggested` waits for a person; `ignored`
 *    (a test fixture, or set aside) is never offered again until a person changes it.
 *  - Promoting an area links a NEW project in place (same checkout, same git history): `promotedProjectId` names it,
 *    the area's memories move to it (re-based onto the promoted folder), and the area stops scoping this project.
 */
import type { CodeProject } from './code.ts';
import type { Id, IsoTimestamp } from './common.ts';
import { defineApi, endpoint, type RequestOptions } from './define.ts';

/** What an area is, from the folder it lives under (`apps/` → app, `packages/` → package, `plugins/` → plugin, …). */
export type ProjectAreaKind = 'app' | 'package' | 'plugin' | 'service' | 'other';
export const PROJECT_AREA_KINDS = [
  'app',
  'package',
  'plugin',
  'service',
  'other',
] as const satisfies readonly ProjectAreaKind[];

/** `suggested`: found, not yet looked at. `confirmed`: scopes memory, instructions and focus. `ignored`: set aside. */
export type ProjectAreaStatus = 'suggested' | 'confirmed' | 'ignored';
export const PROJECT_AREA_STATUSES = [
  'suggested',
  'confirmed',
  'ignored',
] as const satisfies readonly ProjectAreaStatus[];

/** A workspace declaration, a folder with its own manifest and README, or a person. */
export type ProjectAreaSource = 'workspace' | 'manifest' | 'manual';
export const PROJECT_AREA_SOURCES = ['workspace', 'manifest', 'manual'] as const satisfies readonly ProjectAreaSource[];

export interface ProjectArea {
  readonly id: Id;
  /** The project the area belongs to (`CodeProject.id`). */
  readonly projectId: Id;
  /** Root-relative POSIX folder (`plugins/tabletop`); unique within the project. */
  readonly path: string;
  /** Display name: the manifest's package name, else the folder's name; a person may rename it. */
  readonly name: string;
  readonly kind: ProjectAreaKind;
  readonly status: ProjectAreaStatus;
  readonly source: ProjectAreaSource;
  /** The project this area was promoted to (linked in place, same checkout); null while it is an area. */
  readonly promotedProjectId: Id | null;
  readonly createdAt: IsoTimestamp;
}

/** A project's areas, and whether the caller may change them. */
export interface ProjectAreaList {
  readonly projectId: Id;
  /** Sorted by path. */
  readonly areas: readonly ProjectArea[];
  /** The right to work on the project (confirm, ignore, rename, add, promote). */
  readonly canManage: boolean;
}

/** An area added by hand: its folder must exist in the project. */
export interface AddProjectAreaRequest {
  readonly path: string;
  /** Default: the folder's name. */
  readonly name?: string;
  /** Default: from the folder it lives under (`plugins/` → plugin). */
  readonly kind?: ProjectAreaKind;
}

export interface UpdateProjectAreaRequest {
  /** Confirm, ignore, or send back to suggested. */
  readonly status?: ProjectAreaStatus;
  readonly name?: string;
}

/** "Make this area its own project": a new project whose folder IS the area's folder (same checkout, same history). */
export interface PromoteProjectAreaRequest {
  /** Default: the area's name. */
  readonly name?: string;
}

export interface PromoteProjectAreaResult {
  /** The area, now naming the new project in `promotedProjectId`. */
  readonly area: ProjectArea;
  readonly project: CodeProject;
  /** The area's notes moved to the new project (pins included), re-based onto its folder. */
  readonly movedMemories: number;
}

/** Undoing a promotion: the notes go back to the area, and the promoted project is left as it is (delete it apart). */
export interface DemoteProjectAreaResult {
  readonly area: ProjectArea;
  readonly movedMemories: number;
}

// @gen:types

export const areasApi = defineApi({
  endpoints: {
    /** The first read of a project with no areas detects them (suggestions only: nothing scopes until confirmed). */
    listCodeProjectAreas: endpoint.get('/v1/code/projects/:projectId/areas').returns<ProjectAreaList>(),
    /** Detects again: new folders arrive as suggestions; what a person decided stays. */
    detectCodeProjectAreas: endpoint.post('/v1/code/projects/:projectId/areas/detect').returns<ProjectAreaList>(),
    addCodeProjectArea: endpoint
      .post('/v1/code/projects/:projectId/areas')
      .body<AddProjectAreaRequest>()
      .returns<ProjectArea>(),
    updateCodeProjectArea: endpoint
      .patch('/v1/code/projects/:projectId/areas/:areaId')
      .body<UpdateProjectAreaRequest>()
      .returns<ProjectArea>(),
    promoteCodeProjectArea: endpoint
      .post('/v1/code/projects/:projectId/areas/:areaId/promote')
      .body<PromoteProjectAreaRequest>()
      .returns<PromoteProjectAreaResult>(),
    demoteCodeProjectArea: endpoint
      .post('/v1/code/projects/:projectId/areas/:areaId/demote')
      .returns<DemoteProjectAreaResult>(),
    // @gen:endpoints
  },
  client: ({ request }) => ({
    /** The project's areas (detected on the first read). */
    listCodeProjectAreas: (projectId: Id, options?: RequestOptions) =>
      request('listCodeProjectAreas', { path: { projectId } }, options),
    /** Looks for areas again (new suggestions only). */
    detectCodeProjectAreas: (projectId: Id, options?: RequestOptions) =>
      request('detectCodeProjectAreas', { path: { projectId } }, options),
    /** Adds an area by hand (confirmed). */
    addCodeProjectArea: (projectId: Id, body: AddProjectAreaRequest, options?: RequestOptions) =>
      request('addCodeProjectArea', { path: { projectId }, body }, options),
    /** Confirms, ignores or renames an area. */
    updateCodeProjectArea: (projectId: Id, areaId: Id, body: UpdateProjectAreaRequest, options?: RequestOptions) =>
      request('updateCodeProjectArea', { path: { projectId, areaId }, body }, options),
    /** Makes the area its own project, linked in place; its notes move with it. */
    promoteCodeProjectArea: (projectId: Id, areaId: Id, body: PromoteProjectAreaRequest, options?: RequestOptions) =>
      request('promoteCodeProjectArea', { path: { projectId, areaId }, body }, options),
    /** Moves a promoted area's notes back (the promoted project stays). */
    demoteCodeProjectArea: (projectId: Id, areaId: Id, options?: RequestOptions) =>
      request('demoteCodeProjectArea', { path: { projectId, areaId } }, options),
    // @gen:client
  }),
});
