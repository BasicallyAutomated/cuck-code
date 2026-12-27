/**
 * The file tree's rules for a new name, checked before anything is sent (the server checks them again: its rules are
 * server/features/code/tree-adds.ts). A name may be a nested path (`docs/notes.md` makes `docs/` too); each part is a
 * plain name: not empty, not `.` or `..`, not `.git` (nor as Windows spells it), no `\` or control characters, no `:`, no
 * trailing dot or space, not a Windows device name, at most 255 bytes. A first part
 * that is already in the folder is taken (unless it is a folder and the new path goes inside it).
 */
import type { PlainCopyKey } from '../../../../copy/index.ts';

// eslint-disable-next-line no-control-regex -- the rule is about control characters
const CONTROL = /[\u0000-\u001f\u007f]/;
const MAX_NAME_BYTES = 255;
// Names Windows reads otherwise (the server runs there too): device names, and `.git`'s 8.3 short name.
const DEVICE = /^(con|prn|aux|nul|com[0-9\u00b9\u00b2\u00b3]|lpt[0-9\u00b9\u00b2\u00b3])(\..*)?$/i;
const SHORT_GIT = /^git~\d+$/i;

/** What the folder already holds, by name (from its listing). */
export interface Sibling {
  readonly name: string;
  readonly kind: 'file' | 'dir' | 'symlink';
}

/** Why `name` cannot be created in a folder holding `siblings`, or null when it can. */
export function newNameProblem(name: string, siblings: readonly Sibling[]): PlainCopyKey | null {
  const trimmed = name.trim();
  if (trimmed === '') return 'code.explorer.name.empty';
  if (trimmed.includes('\\')) return 'code.explorer.name.backslash';
  if (CONTROL.test(trimmed)) return 'code.explorer.name.control';
  const parts = trimmed.split('/');
  for (const part of parts) {
    if (part === '' || part === '.' || part === '..') return 'code.explorer.name.part';
    if (part.replace(/[. ]+$/, '').toLowerCase() === '.git' || SHORT_GIT.test(part)) return 'code.explorer.name.git';
    if (part.includes(':') || /[. ]$/.test(part) || DEVICE.test(part)) return 'code.explorer.name.portable';
    if (new TextEncoder().encode(part).length > MAX_NAME_BYTES) return 'code.explorer.name.long';
  }
  const first = siblings.find((sibling) => sibling.name === parts[0]);
  if (first !== undefined && (parts.length === 1 || first.kind !== 'dir')) return 'code.explorer.name.taken';
  return null;
}

/** `name` inside `folder` (`.` is the project's root). */
export const joinPath = (folder: string, name: string): string =>
  folder === '.' || folder === '' ? name : `${folder}/${name}`;

/** The folder holding `path` (`.` for the root). */
export function parentPath(path: string): string {
  const slash = path.lastIndexOf('/');
  return slash < 0 ? '.' : path.slice(0, slash);
}
