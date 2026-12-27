/**
 * Where the projects home's cards lead: a folder (`/code?folder=<id>`), every project (`/code`), a project, and an
 * admin's Everyone's projects (`/code?projects=everyone`).
 */
import { paths } from '../../../../app/route-paths.ts';
import {
  CODE_GROUP_PARAM,
  CODE_PROJECT_PARAM,
  CODE_PROJECTS_EVERYONE,
  CODE_PROJECTS_VIEW_PARAM,
} from '../../params.ts';

export const folderPath = (groupId: string): string =>
  `${paths.route('code')}?${CODE_GROUP_PARAM}=${encodeURIComponent(groupId)}`;

export const allProjectsPath = (): string => paths.route('code');

export const projectPath = (projectId: string): string =>
  `${paths.route('code')}?${CODE_PROJECT_PARAM}=${encodeURIComponent(projectId)}`;

export const everyonesProjectsPath = (): string =>
  `${paths.route('code')}?${CODE_PROJECTS_VIEW_PARAM}=${CODE_PROJECTS_EVERYONE}`;
