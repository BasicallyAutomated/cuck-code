/**
 * Repository locations shared by the scripts. Resolved from this file rather than `process.cwd()` so the
 * scripts behave the same when run from a subdirectory, from CI, or from Vitest.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

/** Repo-relative path with forward slashes (stable across OSes; used as keys in manifests and reports). */
export function toPosix(relPath: string): string {
  return relPath.split(path.sep).join('/');
}

export interface PackageInfo {
  readonly name: string;
  readonly version: string;
  readonly repositoryUrl: string | undefined;
  readonly license: string | undefined;
}

/** The root package.json — the single source of the app version (tauri.conf.json points at it too). */
export function readPackageInfo(root: string = REPO_ROOT): PackageInfo {
  const raw: unknown = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
  if (typeof raw !== 'object' || raw === null) throw new Error('package.json is not an object');
  const pkg = raw as Record<string, unknown>;
  const name = pkg['name'];
  const version = pkg['version'];
  if (typeof name !== 'string' || typeof version !== 'string')
    throw new Error('package.json needs string "name" and "version"');
  const repository = pkg['repository'];
  const repositoryUrl =
    typeof repository === 'string'
      ? repository
      : typeof repository === 'object' &&
          repository !== null &&
          typeof (repository as { url?: unknown }).url === 'string'
        ? (repository as { url: string }).url
        : undefined;
  const license = typeof pkg['license'] === 'string' ? pkg['license'] : undefined;
  return { name, version, repositoryUrl, license };
}
