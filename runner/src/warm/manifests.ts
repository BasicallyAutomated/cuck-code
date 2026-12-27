/**
 * The manifests a warm image depends on (A3.18): a change to any of them is a new warm key, so the next sandbox the
 * project makes comes from a rebuilt image. Two kinds:
 *
 *   installed   the build installs from it, into the image (outside /work, which is the project folder itself)
 *               requirements.txt → `pip install -r` into the image's site-packages
 *               package-lock.json + package.json → `npm ci --ignore-scripts` into /opt/cc-warm/node, on NODE_PATH
 *   keyed       read only for the key: a change rebuilds, nothing is installed from it (the other lockfiles: their
 *               packages land in /work, which persists with the folder)
 *
 * `.devcontainer/devcontainer.json` is read separately (./devcontainer.ts) and keys the image the same way.
 */
import { createHash } from 'node:crypto';
import { readProjectFile } from './files.ts';

export interface ManifestSpec {
  readonly path: string;
  readonly use: 'installed' | 'keyed';
}

export const MANIFESTS: readonly ManifestSpec[] = [
  { path: 'requirements.txt', use: 'installed' },
  { path: 'package.json', use: 'installed' },
  { path: 'package-lock.json', use: 'installed' },
  { path: 'pnpm-lock.yaml', use: 'keyed' },
  { path: 'yarn.lock', use: 'keyed' },
  { path: 'pyproject.toml', use: 'keyed' },
  { path: 'poetry.lock', use: 'keyed' },
  { path: 'Pipfile.lock', use: 'keyed' },
  { path: 'Cargo.toml', use: 'keyed' },
  { path: 'Cargo.lock', use: 'keyed' },
  { path: 'go.mod', use: 'keyed' },
  { path: 'go.sum', use: 'keyed' },
  { path: 'Gemfile.lock', use: 'keyed' },
];

export interface ManifestRead {
  /** Path → sha256 of each manifest present (sorted by path when keyed). */
  readonly hashes: Readonly<Record<string, string>>;
  /** The text of the manifests the build installs from (only those). */
  readonly installed: Readonly<Record<string, string>>;
  /** Manifests the runner refused to read (a symlink, too large): named in the warm status. */
  readonly refused: readonly { readonly path: string; readonly reason: string }[];
}

export const sha256 = (text: string): string => createHash('sha256').update(text, 'utf8').digest('hex');

export async function readManifests(
  projectDir: string,
  specs: readonly ManifestSpec[] = MANIFESTS,
): Promise<ManifestRead> {
  const hashes: Record<string, string> = {};
  const installed: Record<string, string> = {};
  const refused: { path: string; reason: string }[] = [];
  for (const spec of specs) {
    const file = await readProjectFile(projectDir, spec.path);
    if (file.kind === 'refused') refused.push({ path: spec.path, reason: file.reason });
    if (file.kind !== 'file') continue;
    hashes[spec.path] = sha256(file.text);
    if (spec.use === 'installed') installed[spec.path] = file.text;
  }
  return { hashes, installed, refused };
}
