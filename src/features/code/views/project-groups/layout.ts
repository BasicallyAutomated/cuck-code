/**
 * What the projects home draws from the projects list and the person's folders (pure, so it is tested alone): the
 * projects at the top level (in no folder), each folder's projects in the list's order, and the folders after a move
 * (the optimistic answer a drag shows before the server's). A project is in at most one folder; a folder's id for a
 * project the list does not hold (beyond its first page, or gone) is ignored.
 */
import type { CodeProject, CodeProjectGroup } from '../../../../api/contract/index.ts';

/** The drop target that takes a project out of the open folder (never a folder's id: ids are uuids). */
export const TOP_LEVEL_TARGET = 'top-level';

export interface ProjectsLayout {
  /** Projects in no folder, in the list's order. */
  readonly topLevel: readonly CodeProject[];
  /** The folder each placed project is in. */
  readonly folderOf: ReadonlyMap<string, string>;
  /** A folder's projects, in the list's order. */
  readonly inFolder: (groupId: string) => readonly CodeProject[];
}

export function layoutOf(projects: readonly CodeProject[], groups: readonly CodeProjectGroup[]): ProjectsLayout {
  const folderOf = new Map<string, string>();
  for (const group of groups) for (const projectId of group.projectIds) folderOf.set(projectId, group.id);
  return {
    topLevel: projects.filter((project) => !folderOf.has(project.id)),
    folderOf,
    inFolder: (groupId) => projects.filter((project) => folderOf.get(project.id) === groupId),
  };
}

/** The folders with `projectId` moved into `groupId` (out of any other), or to the top level (null). */
export function withPlacement(
  groups: readonly CodeProjectGroup[],
  projectId: string,
  groupId: string | null,
): readonly CodeProjectGroup[] {
  return groups.map((group) => {
    const without = group.projectIds.filter((id) => id !== projectId);
    if (group.id === groupId) return { ...group, projectIds: [...without, projectId] };
    return without.length === group.projectIds.length ? group : { ...group, projectIds: without };
  });
}
