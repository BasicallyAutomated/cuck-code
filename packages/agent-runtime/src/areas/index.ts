/** Project areas: the shapes, `detectAreas` and the path lookup (./types.ts says what an area is). */
export type { AreaKind, AreaSource, AreaStatus, AreaSuggestion, DetectAreasInput } from './types.ts';
export { AREA_KINDS, AREA_SOURCES, AREA_STATUSES } from './types.ts';
export {
  cargoWorkspaceGlobs,
  detectAreas,
  globToRegExp,
  packageJsonWorkspaceGlobs,
  pnpmWorkspaceGlobs,
} from './detect.ts';
export { areaForPath, isUnderArea, normalizeAreaPath } from './path.ts';
export type { FolderLink, FolderLinkMatch, FolderResolution, GitCheckout, ResolveFolderOptions } from './link.ts';
export { isInsideFolder, resolveFolderLink } from './link.ts';
