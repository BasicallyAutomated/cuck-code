/**
 * Project areas (decided 2026-11-21): a monorepo stays ONE project, and each of its sub-projects
 * (`plugins/<game>`, `apps/*`, `packages/*`) is an AREA: a root-relative folder with its own memory scope and its own
 * instructions. Any area can later be PROMOTED to its own project linked in place (same checkout, same history, its
 * memories moved with it). The app's contract mirrors these shapes (src/api/contract/areas.ts ›
 * `ProjectArea`; tests/unit/agent-runtime/areas.test.ts pins the two together).
 *
 * Path rules every lane keeps: an area path is root-relative POSIX (`plugins/tabletop`): no leading or trailing
 * slash, no `.` or `..` segment, no backslash, never empty (the root is "no area", null). Areas never nest: an
 * area's folder is never inside another area's (`detectAreas` keeps the outer one).
 */

/** What an area is, from the folder it lives under (`apps/` → app, `packages/` → package, `plugins/` → plugin, …). */
export type AreaKind = 'app' | 'package' | 'plugin' | 'service' | 'other';
export const AREA_KINDS = ['app', 'package', 'plugin', 'service', 'other'] as const satisfies readonly AreaKind[];

/**
 * - `suggested`: found by `detectAreas`, not yet looked at by a person. Not used for scoping (no memory, no focus).
 * - `confirmed`: a person accepted it: memory, instructions and session focus scope by it (`areaForPath`).
 * - `ignored`: a person (or the detector, for a test fixture) set it aside: never offered, never scoped by.
 */
export type AreaStatus = 'suggested' | 'confirmed' | 'ignored';
export const AREA_STATUSES = ['suggested', 'confirmed', 'ignored'] as const satisfies readonly AreaStatus[];

/**
 * Where it came from: a workspace declaration (`pnpm-workspace.yaml`, package.json `workspaces`, Cargo
 * `[workspace] members`), a folder holding its own manifest plus a README (no workspace declared), or a person.
 */
export type AreaSource = 'workspace' | 'manifest' | 'manual';
export const AREA_SOURCES = ['workspace', 'manifest', 'manual'] as const satisfies readonly AreaSource[];

/** One area as `detectAreas` suggests it: a `ProjectArea` without the fields the host's store assigns. */
export interface AreaSuggestion {
  /** Root-relative POSIX folder (`plugins/tabletop`). */
  readonly path: string;
  /** The manifest's package name (`@autohub/web`, a Cargo `[package] name`), else the folder's name. */
  readonly name: string;
  readonly kind: AreaKind;
  /** `suggested`, or `ignored` for a folder that looks like a test fixture. Never `confirmed`: a person confirms. */
  readonly status: Exclude<AreaStatus, 'confirmed'>;
  readonly source: Exclude<AreaSource, 'manual'>;
}

/** What `detectAreas` reads: the repo's file list and a reader for the few small manifests it opens. */
export interface DetectAreasInput {
  /** Every repo-relative file path (POSIX, `apps/web/package.json`); folders are implied by the files under them. */
  readonly paths: readonly string[];
  /**
   * Reads one small repo-relative file (a manifest or a workspace file). Null (or a rejection) when it cannot be
   * read: the detector then treats the manifest as present but empty.
   */
  readonly readFile: (path: string) => Promise<string | null> | string | null;
}
