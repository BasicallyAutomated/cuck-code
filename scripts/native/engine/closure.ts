/**
 * The packages one importer needs out of a hoisted node_modules, each at the folder Node would resolve it from
 * (walking up from the requiring package, skipping `node_modules` folders themselves, as Node's resolver does). Used
 * by ./tree.ts to copy the server's dependency closure, and nothing of the web app's, into the engine tree.
 * Folders are relative to `root`, with `/`.
 */
import { existsSync, lstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

interface Manifest {
  readonly dependencies?: Readonly<Record<string, string>>;
  readonly optionalDependencies?: Readonly<Record<string, string>>;
  readonly peerDependencies?: Readonly<Record<string, string>>;
}

function manifest(root: string, folder: string): Manifest {
  return JSON.parse(readFileSync(join(root, folder, 'package.json'), 'utf8')) as Manifest;
}

/** Where Node finds `name` when `folder` imports it, or `null`. A symlink (a workspace link) is not a package here. */
export function resolveFrom(root: string, folder: string, name: string): string | null {
  const parts = folder === '.' ? [] : folder.split('/');
  for (let depth = parts.length; depth >= 0; depth -= 1) {
    if (depth > 0 && parts[depth - 1] === 'node_modules') continue;
    const base = parts.slice(0, depth).join('/');
    const candidate = `${base === '' ? '' : `${base}/`}node_modules/${name}`;
    const path = join(root, candidate);
    if (existsSync(join(path, 'package.json')) && !lstatSync(path).isSymbolicLink()) return candidate;
  }
  return null;
}

/**
 * Every package folder `importer` (a folder under `root` with a package.json) needs, plus `extra` names imported from
 * the root folder. A missing required dependency throws; a missing optional or peer dependency is left out.
 */
export function dependencyClosure(root: string, importer: string, extra: readonly string[] = []): string[] {
  const found = new Set<string>();
  const queue: { readonly from: string; readonly name: string; readonly required: boolean }[] = [];
  const enqueue = (from: string, deps: Manifest): void => {
    for (const name of Object.keys(deps.dependencies ?? {})) queue.push({ from, name, required: true });
    for (const name of Object.keys(deps.optionalDependencies ?? {})) queue.push({ from, name, required: false });
    for (const name of Object.keys(deps.peerDependencies ?? {})) queue.push({ from, name, required: false });
  };
  enqueue(importer, manifest(root, importer));
  // Imported from the root: found there, or (placed there by the caller) wherever the importer has it.
  for (const name of extra)
    queue.push({ from: resolveFrom(root, '.', name) === null ? importer : '.', name, required: true });
  for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
    const folder = resolveFrom(root, next.from, next.name);
    if (folder === null) {
      if (next.required) throw new Error(`${next.from} needs ${next.name}, which the install did not provide`);
      continue;
    }
    if (found.has(folder)) continue;
    found.add(folder);
    enqueue(folder, manifest(root, folder));
  }
  return [...found].sort();
}
