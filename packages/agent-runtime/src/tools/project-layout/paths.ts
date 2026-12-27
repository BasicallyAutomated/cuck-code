/**
 * Absolute paths as a tool host sees them (POSIX, or `C:\…` on Windows), normalized without the file system: the gate
 * runs on the hub or the person's machine and decides about paths on ANY host (a worker, a sandbox), so it cannot
 * use the local `path` module's idea of absolute. Symlinks are the other half (./gate.ts: a host's real paths).
 */

export interface HostPaths {
  /** The tool host's root, absolute in the host's terms. Relative tool paths are relative to it. */
  readonly root: string;
  /** Windows host: `\` separates too and comparisons ignore case. */
  readonly windows?: boolean;
}

const DRIVE = /^[A-Za-z]:[\\/]/;

export function isAbsoluteHostPath(value: string, windows = false): boolean {
  return value.startsWith('/') || (windows && (DRIVE.test(value) || value.startsWith('\\\\')));
}

/** `/a/b/../c/./d` → `/a/c/d`; `C:\a\..\b` → `C:/b`. A climb past the top stays at the top. */
export function normalizeAbsolute(value: string, windows = false): string {
  const unified = windows ? value.replace(/\\/g, '/') : value;
  let prefix = '/';
  let rest = unified;
  if (windows && DRIVE.test(unified)) {
    prefix = `${unified.slice(0, 2).toUpperCase()}/`;
    rest = unified.slice(3);
  }
  const out: string[] = [];
  for (const segment of rest.split('/')) {
    if (segment === '' || segment === '.') continue;
    if (segment === '..') out.pop();
    else out.push(segment);
  }
  return prefix + out.join('/');
}

/** A tool's path (relative to the host root, or absolute) as a normalized absolute host path. */
export function toHostAbsolute(paths: HostPaths, value: string): string {
  const windows = paths.windows ?? false;
  if (isAbsoluteHostPath(value, windows)) return normalizeAbsolute(value, windows);
  return normalizeAbsolute(`${paths.root}/${value}`, windows);
}

/** Whether `child` is `parent` or inside it (both normalized absolute host paths). */
export function isWithin(parent: string, child: string, windows = false): boolean {
  const a = windows ? parent.toLowerCase() : parent;
  const b = windows ? child.toLowerCase() : child;
  if (a === b) return true;
  return b.startsWith(a.endsWith('/') ? a : `${a}/`);
}

/** `child` relative to `parent` (POSIX separators), or null when it is not inside. `.` for the folder itself. */
export function relativeWithin(parent: string, child: string, windows = false): string | null {
  if (!isWithin(parent, child, windows)) return null;
  const rest = child.slice(parent.length).replace(/^\//, '');
  return rest === '' ? '.' : rest;
}
