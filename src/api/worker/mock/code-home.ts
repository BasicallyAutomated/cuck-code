/**
 * The Code tab home's mock fragment (contract: src/api/contract/code-home.ts): the person's folders of projects, each
 * card's activity and the pins of every kind, kept in memory over the code mock's workspace (its projects, sessions
 * and session pins). Like the server (server/features/code-home): a folder's name is unique without case, a project
 * is in at most one folder, deleting a folder puts its projects back at the top level, and a pin whose target is gone
 * is left out of the list.
 */
import type {
  CodePin,
  CodePinTargetKind,
  CodeProject,
  CodeProjectActivity,
  CodeProjectGroup,
  CodeSession,
  codeHomeApi,
} from '../../contract/index.ts';
import { CODE_PINS_MAX, CODE_PROJECT_GROUPS_MAX, codeProjectGroupNameKey } from '../../contract/index.ts';
import { codeApi } from '../../contract/code.ts';
import { CODE_HOME_ERRORS, GROUP_ID_PREFIX, createCodeHomeMocks } from '../../../mocks/code-home.mock.ts';
import { ApiFailure } from '../../errors.ts';
import type { MockFeature, MockFragment } from './context.ts';

const byName = (a: CodeProjectGroup, b: CodeProjectGroup): number =>
  a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }) || (a.id < b.id ? -1 : 1);

export const createCodeHomeMock: MockFeature<typeof codeHomeApi> = (mock) => {
  const data = mock.data.endpoints;
  const groups = new Map<string, CodeProjectGroup>(data.listCodeProjectGroups.populated.groups.map((g) => [g.id, g]));
  const projectPins = new Map<string, string>();
  let nextId = 1;

  const projects = (): readonly CodeProject[] => mock.code?.projects() ?? [];
  const visible = (): ReadonlySet<string> => new Set(projects().map((project) => project.id));
  const view = (group: CodeProjectGroup): CodeProjectGroup => {
    const seen = visible();
    return { ...group, projectIds: group.projectIds.filter((id) => seen.has(id)) };
  };
  const list = () => ({ groups: [...groups.values()].sort(byName).map(view) });
  const groupOf = (groupId: string): CodeProjectGroup => {
    const found = groups.get(groupId);
    if (found === undefined) throw new ApiFailure(CODE_HOME_ERRORS.groupNotFound.error);
    return found;
  };
  const checkName = (name: string, except: string | null): string => {
    const trimmed = name.trim();
    const key = codeProjectGroupNameKey(trimmed);
    const taken = [...groups.values()].some(
      (group) => group.id !== except && codeProjectGroupNameKey(group.name) === key,
    );
    if (taken) throw new ApiFailure(CODE_HOME_ERRORS.nameTaken.error);
    return trimmed;
  };
  /** Takes the projects out of every folder, then (unless `to` is null) puts them in `to`. */
  const place = (projectIds: readonly string[], to: string | null): void => {
    const moving = new Set(projectIds);
    for (const group of groups.values()) {
      if (group.projectIds.some((id) => moving.has(id))) {
        groups.set(group.id, { ...group, projectIds: group.projectIds.filter((id) => !moving.has(id)) });
      }
    }
    if (to === null) return;
    const target = groupOf(to);
    groups.set(to, { ...target, projectIds: [...target.projectIds, ...projectIds], updatedAt: mock.iso() });
  };

  const activityOf = (project: CodeProject): CodeProjectActivity | null => {
    const sessions = (mock.code?.sessions(project.id) ?? []).filter(
      (session: CodeSession) => session.status !== 'closed',
    );
    if (sessions.length === 0) return null;
    return {
      projectId: project.id,
      lastActivityAt:
        sessions
          .map((session) => session.updatedAt)
          .sort()
          .at(-1) ?? null,
      sessions: sessions.length,
      running: sessions.filter((session) => session.status === 'running').length,
      waiting: sessions.filter((session) => session.status === 'waiting').length,
    };
  };

  const pins = (): readonly CodePin[] => {
    const byId = new Map(projects().map((project) => [project.id, project]));
    const all: CodePin[] = [
      ...(mock.code?.pinned() ?? []).map(({ session, projectName }): CodePin => ({
        kind: 'session',
        pinnedAt: session.pinnedAt ?? session.updatedAt,
        session,
        projectName,
      })),
      ...[...projectPins].flatMap(([projectId, pinnedAt]): CodePin[] => {
        const project = byId.get(projectId);
        return project === undefined ? [] : [{ kind: 'project', pinnedAt, project }];
      }),
      ...[...groups.values()].flatMap((group): CodePin[] =>
        group.pinnedAt === null ? [] : [{ kind: 'group', pinnedAt: group.pinnedAt, group: view(group) }],
      ),
    ];
    return all.sort((a, b) => (a.pinnedAt < b.pinnedAt ? 1 : a.pinnedAt > b.pinnedAt ? -1 : 0)).slice(0, CODE_PINS_MAX);
  };

  const setPin = (kind: CodePinTargetKind, targetId: string, pinned: boolean): string | null => {
    if (kind === 'group') {
      const group = groupOf(targetId);
      const pinnedAt = pinned ? (group.pinnedAt ?? mock.iso()) : null;
      groups.set(targetId, { ...group, pinnedAt });
      return pinnedAt;
    }
    mock.code?.requireProject(targetId);
    if (!pinned) {
      projectPins.delete(targetId);
      return null;
    }
    const pinnedAt = projectPins.get(targetId) ?? mock.iso();
    projectPins.set(targetId, pinnedAt);
    return pinnedAt;
  };

  return {
    listCodeProjectGroups: (_params, ctx) =>
      mock.query('listCodeProjectGroups', undefined, null, ctx, data.listCodeProjectGroups, (mode) =>
        mode === 'empty' ? data.listCodeProjectGroups.empty : list(),
      ),
    createCodeProjectGroup: ({ body }, ctx) =>
      mock.mutation('createCodeProjectGroup', null, ctx, data.createCodeProjectGroup, () => {
        if (groups.size >= CODE_PROJECT_GROUPS_MAX) throw new ApiFailure(CODE_HOME_ERRORS.tooMany.error);
        const now = mock.iso();
        const group: CodeProjectGroup = {
          id: `${GROUP_ID_PREFIX}${String(nextId++)}`,
          name: checkName(body.name, null),
          projectIds: [],
          pinnedAt: null,
          createdAt: now,
          updatedAt: now,
        };
        groups.set(group.id, group);
        for (const projectId of body.projectIds ?? []) mock.code?.requireProject(projectId);
        place(body.projectIds ?? [], group.id);
        return view(groupOf(group.id));
      }),
    updateCodeProjectGroup: ({ path, body }, ctx) =>
      mock.mutation('updateCodeProjectGroup', null, ctx, data.updateCodeProjectGroup, () => {
        const group = groupOf(path.groupId);
        const next = { ...group, name: checkName(body.name, group.id), updatedAt: mock.iso() };
        groups.set(group.id, next);
        return view(next);
      }),
    deleteCodeProjectGroup: ({ path }, ctx) =>
      mock.mutation('deleteCodeProjectGroup', null, ctx, data.deleteCodeProjectGroup, () => {
        groupOf(path.groupId);
        groups.delete(path.groupId);
        return list();
      }),
    placeCodeProject: ({ path, body }, ctx) =>
      mock.mutation('placeCodeProject', null, ctx, data.placeCodeProject, () => {
        mock.code?.requireProject(path.projectId);
        if (body.groupId !== null) groupOf(body.groupId);
        place([path.projectId], body.groupId);
        return list();
      }),
    listCodeProjectActivity: (_params, ctx) =>
      mock.query('listCodeProjectActivity', undefined, null, ctx, data.listCodeProjectActivity, (mode) =>
        mode === 'empty'
          ? data.listCodeProjectActivity.empty
          : { projects: projects().flatMap((project) => activityOf(project) ?? []) },
      ),
    listCodePins: (_params, ctx) =>
      mock.query('listCodePins', undefined, null, ctx, data.listCodePins, (mode) =>
        mode === 'empty' ? data.listCodePins.empty : { pins: pins() },
      ),
    setCodePin: ({ body }, ctx) =>
      mock.mutation('setCodePin', null, ctx, data.setCodePin, () => ({
        kind: body.kind,
        targetId: body.targetId,
        pinnedAt: setPin(body.kind, body.targetId, body.pinned),
      })),
    // @gen:handlers
  };
};

export const codeHomeMockFragment: MockFragment<typeof codeHomeApi> = {
  needs: [codeApi],
  data: createCodeHomeMocks,
  handlers: createCodeHomeMock,
};
