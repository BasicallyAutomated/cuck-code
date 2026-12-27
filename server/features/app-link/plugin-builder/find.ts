/**
 * The packed plugins of a project (P.12): the `.ahplugin` files `autohub-plugin pack <folder> --out <folder>/dist-packages`
 * made. Looked for by a bounded walk (depth 4, never inside `node_modules` or `.git`), newest first, so the list is
 * exactly the project's own files and nothing the person did not make there.
 */
import { lstat, readdir, readFile, realpath } from 'node:fs/promises';
import path from 'node:path';
import { APP_LINK_PLUGIN_STAGE_MAX_BYTES } from '../../../../packages/sdk/src/hub/app-link/index.ts';
import type { AppLinkPluginPackage } from '../../../../src/api/contract/index.ts';

export const PLUGIN_PACKAGE_EXTENSION = '.ahplugin';
const SKIP = new Set(['node_modules', '.git']);
const MAX_DEPTH = 4;
const MAX_FOUND = 50;

export async function findPluginPackages(root: string): Promise<readonly AppLinkPluginPackage[]> {
  const found: AppLinkPluginPackage[] = [];
  const walk = async (dir: string, depth: number): Promise<void> => {
    if (depth > MAX_DEPTH || found.length >= MAX_FOUND) return;
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!SKIP.has(entry.name)) await walk(full, depth + 1);
      } else if (entry.isFile() && entry.name.endsWith(PLUGIN_PACKAGE_EXTENSION)) {
        const info = await lstat(full);
        found.push({
          path: path.relative(root, full).split(path.sep).join('/'),
          bytes: info.size,
          modifiedAt: info.mtime.toISOString(),
          stageable: info.size <= APP_LINK_PLUGIN_STAGE_MAX_BYTES,
        });
      }
    }
  };
  await walk(root, 0);
  return found.sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt));
}

/** Why a named package cannot be read (never a path outside the project, a link, or anything but a package). */
export class PackageRefusal extends Error {
  readonly code: 'no-such-package' | 'not-a-package' | 'unsafe';
  constructor(code: PackageRefusal['code'], message: string) {
    super(message);
    this.name = 'PackageRefusal';
    this.code = code;
  }
}

/** The bytes of one package of the project, confined to its folder by real path; refused otherwise. */
export async function readPluginPackage(root: string, relative: string): Promise<Uint8Array> {
  if (!relative.endsWith(PLUGIN_PACKAGE_EXTENSION) || relative.includes('\0'))
    throw new PackageRefusal('not-a-package', `${relative} is not an ${PLUGIN_PACKAGE_EXTENSION} package.`);
  const full = path.resolve(root, relative);
  const inside = (base: string, target: string) => target === base || target.startsWith(base + path.sep);
  if (!inside(path.resolve(root), full)) throw new PackageRefusal('unsafe', 'That path is outside the project.');
  const info = await lstat(full).catch(() => null);
  if (info === null) throw new PackageRefusal('no-such-package', `There is no package ${relative} in the project.`);
  if (!info.isFile()) throw new PackageRefusal('unsafe', 'Only a plain file can be staged (not a link or a folder).');
  if (!inside(await realpath(root), await realpath(full)))
    throw new PackageRefusal('unsafe', 'That path is outside the project.');
  return new Uint8Array(await readFile(full));
}
