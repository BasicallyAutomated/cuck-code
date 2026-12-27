/**
 * The file moves project folders make on this server's own disk: a stray file into a project's subfolder, a stray
 * deleted. Each acts on exactly the path it was given, never follows a symlink, and never leaves the project folder
 * it was asked about. (A session's scratch, removed and swept: packages/cli/src/local/project-folder-node.ts.)
 */
import { copyFile, lstat, mkdir, realpath, rename, unlink } from 'node:fs/promises';
import path from 'node:path';
import { isSafeSegment, placeFor, type LayoutKind, type ProjectLayout } from '@cuckcode/agent-runtime/tools';
import { forbidden } from '../../core/errors.ts';
import { ensureFolder } from './folder.ts';

const within = (parent: string, child: string) => child === parent || child.startsWith(parent + path.sep);

/** Whether `file` (or its nearest existing parent, by real path) is inside the projects root. */
export async function isInsideRoot(root: string, file: string): Promise<boolean> {
  let current = path.resolve(file);
  for (;;) {
    const real = await realpath(current).catch(() => null);
    if (real !== null) return within(root, path.join(real, path.relative(current, path.resolve(file))));
    const parent = path.dirname(current);
    if (parent === current) return false;
    current = parent;
  }
}

/** A free name in `dir` for `base` (`report.csv`, then `report-1.csv`, …). */
async function freeName(dir: string, base: string): Promise<string> {
  const dot = base.lastIndexOf('.');
  const stem = dot <= 0 ? base : base.slice(0, dot);
  const extension = dot <= 0 ? '' : base.slice(dot);
  for (let n = 0; n < 1000; n++) {
    const name = n === 0 ? base : `${stem}-${String(n)}${extension}`;
    if ((await lstat(path.join(dir, name)).catch(() => null)) === null) return name;
  }
  throw forbidden('No free name for that file in the project.');
}

/** A file name the layout accepts, made from `base` (other characters become `-`). */
function safeName(base: string): string {
  const cleaned = base.replace(/[^\p{L}\p{N} ._-]/gu, '-').replace(/^[^\p{L}\p{N}]+/u, '');
  return isSafeSegment(cleaned) ? cleaned : 'file';
}

/** Moves `file` into the project's folder for `kind`; answers the project-relative path it landed at. */
export async function relocate(
  root: string,
  folderOfProject: string,
  layout: ProjectLayout,
  kind: Exclude<LayoutKind, 'scratch'>,
  file: string,
): Promise<string> {
  // The project's folder (its own setting or the default: ./folder.ts), made if missing and inside the root.
  const projectDir = await ensureFolder(root, folderOfProject);
  const folder = path.resolve(projectDir, layout.folders[kind]);
  if (!within(projectDir, folder)) throw forbidden('That folder is outside the project.');
  await mkdir(folder, { recursive: true, mode: 0o700 });
  // Checked again after it exists: a symlinked subfolder must not carry the file out of the project.
  const realFolder = await realpath(folder);
  if (!within(projectDir, realFolder)) throw forbidden('That folder is outside the project.');
  const name = await freeName(realFolder, safeName(path.basename(file)));
  const destination = path.join(realFolder, name);
  try {
    await rename(file, destination);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EXDEV') throw error;
    await copyFile(file, destination);
    await unlink(file);
  }
  return placeFor(layout, kind, name);
}

export async function removeFile(file: string): Promise<void> {
  const stat = await lstat(file);
  if (!stat.isFile()) throw forbidden('Only a file the session left can be deleted.');
  await unlink(file);
}
