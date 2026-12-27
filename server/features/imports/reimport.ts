/**
 * Re-import as a difference (A2d.8; DESIGN.md § Legacy project import › Afterwards): an updated upload or a new commit
 * on the source runs the import again into the SAME project. The new source is staged as usual, then compared with
 * the project as it is:
 *
 *  - `added` and `changed` files are copied in (only those); a file is the same when its text is the same once every
 *    secret shape and every `[secret:NAME]` marker is set aside, so a file whose secret the first import moved into
 *    the store does not count as changed for still holding it at the source;
 *  - `missing` files (in the project, not in the source) are listed and never deleted: they may be the project's
 *    own work since the first import;
 *  - the project's `.git` stays the project's: the source's repository data is not copied over it, so what changed
 *    lands in the working tree for a lane to commit;
 *  - files that only hold secrets are not listed (the secret scan moves their values again and they leave the tree).
 *
 * The report (./report/build.ts) then proposes only analysis material that is new or changed since the item before.
 */
import { createHash } from 'node:crypto';
import { lstat, readFile } from 'node:fs/promises';
import path from 'node:path';
import { SECRET_FILES, SECRET_RULES } from '../../../packages/tool-host/src/policy/secrets.ts';
import { folderSource } from './analysis/source.ts';
import type { StagePlan } from './stage.ts';

const MARKER = /\[secret:[A-Za-z0-9_-]{1,128}\]/g;
const isSecretFile = (file: string): boolean => SECRET_FILES.some((rule) => rule.pattern.test(file));
const insideGit = (file: string): boolean => file === '.git' || file.startsWith('.git/');

/** A file's content with secrets and markers set aside: what "the same file" is compared on. */
export function comparable(bytes: Buffer): string {
  if (bytes.subarray(0, 8000).includes(0)) return createHash('sha256').update(bytes).digest('hex');
  let text = bytes.toString('utf8').replace(MARKER, '\u0000secret');
  for (const rule of SECRET_RULES) {
    text = text.replace(new RegExp(rule.pattern.source, `${rule.pattern.flags.replace('g', '')}g`), '\u0000secret');
  }
  return createHash('sha256').update(text).digest('hex');
}

async function fingerprint(file: string): Promise<string | null> {
  const stat = await lstat(file).catch(() => null);
  if (stat?.isFile() !== true) return null;
  return comparable(await readFile(file));
}

export interface Difference {
  /** The plan narrowed to what is added or changed (what the copy writes). */
  readonly plan: StagePlan;
  readonly added: readonly string[];
  readonly changed: readonly string[];
  readonly missing: readonly string[];
}

/** Compares a staged source (`root` + `plan`) with the project's folder. */
export async function difference(
  root: string,
  plan: StagePlan,
  destination: string,
  dataFolder: string,
): Promise<Difference> {
  const keepGit = (await lstat(path.join(destination, '.git')).catch(() => null))?.isDirectory() === true;
  const added: string[] = [];
  const changed: string[] = [];
  const files = [];
  let bytes = 0;
  const incoming = new Set<string>();
  for (const file of plan.files) {
    if (keepGit && insideGit(file.relative)) continue;
    incoming.add(file.relative);
    const here = await fingerprint(path.join(destination, file.relative));
    const there = await fingerprint(path.join(root, file.relative));
    if (here !== null && here === there) continue;
    if (!isSecretFile(file.relative)) (here === null ? added : changed).push(file.relative);
    files.push(file);
    bytes += file.bytes;
  }
  const missing = (await folderSource(destination, dataFolder).list(new AbortController().signal))
    .map((entry) => entry.path)
    .filter((file) => !incoming.has(file) && !isSecretFile(file));
  return {
    plan: { ...plan, files, bytes, hasGit: keepGit || plan.hasGit },
    added: added.sort(),
    changed: changed.sort(),
    missing: missing.sort(),
  };
}
