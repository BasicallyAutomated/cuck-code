/**
 * Turns the planned brand outputs into concrete file changes against a root directory (the repo, or a
 * `--out` directory). Comparison rules:
 *   - whole text files: exact text after Prettier (the generator owns every byte);
 *   - partially owned JSON: semantic equality of the document, so hand formatting of the keys brand-sync does
 *     not own is never reported as drift (Prettier/format:check owns formatting);
 *   - regions: exact text of the file with the region re-rendered.
 * Pure apart from reading `root` and running Prettier; brand-sync.ts decides whether to write or report.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { PlannedOutput } from './brand-outputs.ts';
import { formatForRepo } from './format.ts';
import { findRegion, hasGeneratedHeader, replaceRegion } from './generated.ts';
import {
  deleteKey,
  formatKeyPath,
  getKey,
  jsonEqual,
  parseJsonObject,
  sameKeyPath,
  setKey,
  type JsonObject,
  type KeyPath,
} from './json-keys.ts';
import { MANIFEST_PATH, serializeManifest, type BrandSyncManifest, type Ownership } from './manifest.ts';

export type ChangeStatus = 'unchanged' | 'create' | 'update' | 'delete';

export interface FileChange {
  readonly path: string;
  readonly status: ChangeStatus;
  /** New content for create/update. */
  readonly content?: string;
  /** Why it differs (for --check reports). */
  readonly detail?: string;
}

export interface SyncPlan {
  readonly changes: readonly FileChange[];
  readonly manifest: BrandSyncManifest;
}

export function readText(root: string, relPath: string): string | undefined {
  try {
    return readFileSync(path.join(root, relPath), 'utf8');
  } catch {
    return undefined;
  }
}

/** Line endings are not drift: a Windows checkout with core.autocrlf must neither fail --check nor get rewritten. */
const sameText = (current: string | undefined, next: string): boolean => current?.replaceAll('\r\n', '\n') === next;

const changeOf = (relPath: string, current: string | undefined, next: string, detail?: string): FileChange =>
  sameText(current, next)
    ? { path: relPath, status: 'unchanged' }
    : {
        path: relPath,
        status: current === undefined ? 'create' : 'update',
        content: next,
        detail: current === undefined ? 'missing' : (detail ?? 'content differs'),
      };

async function planJsonKeys(
  root: string,
  output: Extract<PlannedOutput, { kind: 'json-keys' }>,
  previous: Ownership | undefined,
): Promise<FileChange> {
  const current = readText(root, output.path);
  const before: JsonObject | undefined = current === undefined ? undefined : parseJsonObject(current, output.path);
  const next: JsonObject = structuredClone(before ?? output.skeleton());

  // Keys owned last time but not any more (e.g. the metainfo path of a previous identifier) are removed.
  const previousKeys: readonly KeyPath[] = previous && 'keys' in previous ? previous.keys : [];
  for (const old of previousKeys) {
    if (!output.owned.some((key) => sameKeyPath(key.path, old))) deleteKey(next, old);
  }
  for (const key of output.owned) setKey(next, key.path, key.value);

  if (before !== undefined && jsonEqual(before, next)) return { path: output.path, status: 'unchanged' };
  const differing = before
    ? output.owned
        .filter((key) => !jsonEqual(getKey(before, key.path), key.value))
        .map((key) => formatKeyPath(key.path))
    : [];
  const removed = before
    ? previousKeys.filter((k) => getKey(before, k) !== undefined && getKey(next, k) === undefined)
    : [];
  const detail = [...differing, ...removed.map((k) => `${formatKeyPath(k)} (stale)`)].join(', ');
  const text = await formatForRepo(output.path, `${JSON.stringify(next, null, 2)}\n`);
  return changeOf(output.path, current, text, detail === '' ? undefined : `brand-owned keys differ: ${detail}`);
}

/**
 * Plans every output plus the manifest and the removal of files a previous brand generated.
 * `releases` is passed through to the manifest unchanged.
 */
export async function planSync(
  root: string,
  outputs: readonly PlannedOutput[],
  previous: BrandSyncManifest,
  extra: { readonly dirs: readonly string[]; readonly releases: Readonly<Record<string, string>> },
): Promise<SyncPlan> {
  const changes: FileChange[] = [];
  const files: Record<string, Ownership> = {};

  for (const output of outputs) {
    switch (output.kind) {
      case 'text': {
        files[output.path] = { whole: true };
        changes.push(
          changeOf(output.path, readText(root, output.path), await formatForRepo(output.path, output.content)),
        );
        break;
      }
      case 'json-keys': {
        files[output.path] = { keys: output.owned.map((key) => key.path) };
        changes.push(await planJsonKeys(root, output, previous.files[output.path]));
        break;
      }
      case 'region': {
        const current = readText(root, output.path);
        // Regions are filled only where a hand-written file opted in by carrying the markers.
        if (current === undefined || findRegion(current, output.region) === undefined) break;
        const existing = files[output.path];
        const regions = existing && 'regions' in existing ? existing.regions : [];
        files[output.path] = { regions: [...regions, output.region] };
        changes.push(
          changeOf(output.path, current, replaceRegion(current.replaceAll('\r\n', '\n'), output.region, output.body)),
        );
        break;
      }
    }
  }

  // Whole files the previous brand generated that this one does not: delete them (only if still generated).
  for (const [file, ownership] of Object.entries(previous.files)) {
    if (!('whole' in ownership) || file in files) continue;
    const current = readText(root, file);
    if (current === undefined) continue;
    if (!file.endsWith('.json') && !hasGeneratedHeader(current)) continue;
    changes.push({ path: file, status: 'delete', detail: 'left over from a previous brand' });
  }

  const manifest: BrandSyncManifest = { files, dirs: extra.dirs, releases: extra.releases };
  const manifestText = await formatForRepo(MANIFEST_PATH, serializeManifest(manifest));
  changes.push(changeOf(MANIFEST_PATH, readText(root, MANIFEST_PATH), manifestText));
  return { changes, manifest };
}
