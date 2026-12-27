/**
 * A Python repository's bench venv (A5.43; docs/architecture/end-task-benchmark.md § The judge's ground). Sampleshop's
 * judges need its dependencies, which live in the owner's own `.venv`. Running them with THAT venv would share it
 * between trials (an agent's `pip install` would change every later trial and the owner's environment) and its
 * editable `.pth` points at the owner's checkout at HEAD, so a module an agent deleted from the tree would quietly
 * import from the future instead of failing.
 *
 * So each run copies the venv once into its cache, with every `.pth` that names the owner's checkout removed, and
 * judges run `{python}` (that copy's interpreter) from the tree's root, where `python -m` puts the tree first on the
 * path and nothing else of the repository is on it. The copy is mounted read-only in the sandbox (./sandbox.ts), so
 * no trial changes it. A trial's commands get its `bin` first on PATH, so the agent's own test runs use it too.
 */
import { cp, readdir, readFile, rename, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import type { RepoName } from './repo-tasks.ts';

/** The venv each Python repository's judges need, where it has one. */
export const REPO_VENVS: Readonly<Partial<Record<RepoName, string>>> = {
  sampleshop: '/home/alex/Sampleshop/.venv',
};

const exists = (file: string): Promise<boolean> =>
  stat(file).then(
    () => true,
    () => false,
  );

/** The `.pth` files of `venv` that put `repo` (or anything under it) on the path. */
async function pathFilesNaming(venv: string, repo: string): Promise<string[]> {
  const out: string[] = [];
  const lib = path.join(venv, 'lib');
  for (const version of await readdir(lib).catch(() => [])) {
    const site = path.join(lib, version, 'site-packages');
    for (const name of await readdir(site).catch(() => [])) {
      if (!name.endsWith('.pth')) continue;
      const text = await readFile(path.join(site, name), 'utf8').catch(() => '');
      if (text.split('\n').some((line) => line.trim() === repo || line.trim().startsWith(`${repo}/`)))
        out.push(path.join(site, name));
    }
  }
  return out;
}

/**
 * The bench copy of `source` (the owner's venv of `repo`) under `cache`, made once: the copy, then every `.pth`
 * naming `repo` removed. Returns the copy's folder.
 */
export async function benchVenv(source: string, repo: string, cache: string, name: string): Promise<string> {
  const dest = path.join(cache, 'venvs', name);
  if (await exists(path.join(dest, 'pyvenv.cfg'))) return dest;
  const staging = `${dest}.making`;
  await rm(staging, { recursive: true, force: true });
  await cp(source, staging, { recursive: true, verbatimSymlinks: true });
  for (const file of await pathFilesNaming(staging, path.resolve(repo))) await rm(file, { force: true });
  await rename(staging, dest);
  return dest;
}

/** What a trial in a repository with a bench venv gets: `{python}` for its commands, and the venv's bin on PATH. */
export function venvVars(venv: string | null): {
  readonly vars: Readonly<Record<string, string>>;
  readonly env: Readonly<Record<string, string>>;
} {
  if (venv === null) return { vars: {}, env: {} };
  const bin = path.join(venv, 'bin');
  return {
    vars: { python: path.join(bin, 'python'), venv },
    env: { PATH: `${bin}:${process.env['PATH'] ?? ''}`, VIRTUAL_ENV: venv, PYTHONNOUSERSITE: '1' },
  };
}

/** The `.pth` files of a venv that still name `repo` (the proof's check that a copy is clean). */
export const leftoverPathFiles = pathFilesNaming;
