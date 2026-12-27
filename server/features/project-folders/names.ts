/**
 * Readable project folders (L.14): a project lives at `<projects root>/<its name>`, and a project made for AutoHUB (one
 * linked to a Launch Site job, server/features/app-link) at `<projects root>/AutoHUB/<its name>`. The name is the
 * project's own, made safe as ONE folder name on Windows and Linux:
 *
 *  - only letters, marks, digits, spaces and `._-()&+,@#!'` are kept; anything else (a separator, `<>:"|?*`, a
 *    control character) becomes a space, then runs of spaces collapse;
 *  - no leading dot (a dot-folder is the app's own: `.cc-builds`, `.folder-moves`, `.imports`), no trailing dot or
 *    space (Windows drops them), at most 80 characters;
 *  - a Windows device name (`CON`, `NUL`, `COM1`…, with or without an extension) gets a trailing `_`;
 *  - nothing left: `Project`.
 *
 * Two projects never share a folder: the second "My App" is `My App (2)`. Names are compared without case (Windows
 * folders are case-insensitive), and the projects root's own areas (`AutoHUB`, `scratch`, `backups`, and the `org`,
 * `person` and `server` folders of the layout before L.14, where runs and borrowed sandboxes still work) are taken at
 * the root.
 *
 * The folder is chosen ONCE, when the project is made (or moved: promoted from Scratch, linked to AutoHUB, the
 * one-time move of ./move.ts), and stored (`project_folder_settings.folder`): renaming a project keeps its folder.
 */

/** The folder under the projects root that holds the projects made for AutoHUB. */
export const AUTOHUB_FOLDER = 'AutoHUB';

/** At most this many characters of the project's name make its folder name. */
export const MAX_FOLDER_NAME = 80;

/** Names the projects root keeps for itself (lower case). */
const ROOT_AREAS: ReadonlySet<string> = new Set(['autohub', 'scratch', 'backups', 'org', 'person', 'server']);

const DEVICE_NAMES = /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(\..*)?$/iu;

const UNSAFE = /[^\p{L}\p{M}\p{N} ._\-()&+,@#!']/gu;

/** The project's name as one safe folder name (no numbering: ./names.ts › folderCandidate adds it). */
export function readableFolderName(name: string): string {
  let safe = name.normalize('NFC').replace(UNSAFE, ' ').replace(/\s+/gu, ' ').trim();
  safe = safe.replace(/^[.\s]+/u, '');
  safe = Array.from(safe).slice(0, MAX_FOLDER_NAME).join('');
  safe = safe.replace(/[.\s]+$/u, '');
  if (safe === '') return 'Project';
  return DEVICE_NAMES.test(safe) ? `${safe}_` : safe;
}

/** The `n`th candidate (1-based) for `base`: `base`, then `base (2)`, `base (3)`… */
export function folderCandidate(base: string, n: number): string {
  return n <= 1 ? base : `${base} (${String(n)})`;
}

/** Whether `segment` is one of the projects root's own areas (taken for a project at the root). */
export const isRootArea = (segment: string): boolean => ROOT_AREAS.has(segment.toLowerCase());

/** The key two folder names are compared by (case-insensitive, as Windows compares them). */
export const folderKey = (relative: string): string => relative.normalize('NFC').toLowerCase();

/**
 * The first free folder (relative to the projects root, `/`-separated) for a project called `name`: under
 * `AutoHUB/` when `linked`. `taken(relative)` answers whether a candidate is used (by another project's setting or by
 * something already on disk).
 */
export async function firstFreeFolder(
  name: string,
  linked: boolean,
  taken: (relative: string) => Promise<boolean>,
): Promise<string> {
  const base = readableFolderName(name);
  for (let n = 1; n < 10_000; n += 1) {
    const candidate = folderCandidate(base, n);
    if (!linked && isRootArea(candidate)) continue;
    const relative = linked ? `${AUTOHUB_FOLDER}/${candidate}` : candidate;
    if (!(await taken(relative))) return relative;
  }
  throw new Error(`no free folder for ${base}`);
}

/** Whether `relative` is a readable project folder of the root level (not under AutoHUB, not in a root area). */
export function isRootLevelFolder(relative: string): boolean {
  return !relative.includes('/') && !isRootArea(relative);
}

/** Whether `relative` is under `AutoHUB/`. */
export const isAutohubFolder = (relative: string): boolean =>
  folderKey(relative).startsWith(`${folderKey(AUTOHUB_FOLDER)}/`);
