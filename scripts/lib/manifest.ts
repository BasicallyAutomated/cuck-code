/**
 * scripts/.brand-sync.manifest.json — the sidecar that records what brand-sync owns. It is the only thing
 * brand-audit trusts to know which files, JSON keys and regions are generated (JSON cannot carry the
 * GENERATED header, and a header proves nothing); it also lets a sync remove files a previous brand produced
 * (e.g. a renamed identifier), and
 * remembers the release date of each version for the AppStream metainfo (dates must not change per run).
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { GENERATED_MARKER } from './generated.ts';
import type { KeyPath } from './json-keys.ts';

export const MANIFEST_PATH = 'scripts/.brand-sync.manifest.json';

export type Ownership =
  /** The whole file is generated. */
  | { readonly whole: true }
  /** Only these key paths of a JSON file are generated (the rest belongs to hand-written config). */
  | { readonly keys: readonly KeyPath[] }
  /** Only these `<!-- brand:<name>:start/end -->` regions are generated. */
  | { readonly regions: readonly string[] };

export interface BrandSyncManifest {
  readonly files: Readonly<Record<string, Ownership>>;
  /** Directories whose content is generated (rasterized icons). */
  readonly dirs: readonly string[];
  /** package.json version → first sync date (YYYY-MM-DD), newest first when rendered. */
  readonly releases: Readonly<Record<string, string>>;
}

export const EMPTY_MANIFEST: BrandSyncManifest = { files: {}, dirs: [], releases: {} };

function isOwnership(value: unknown): value is Ownership {
  if (typeof value !== 'object' || value === null) return false;
  const record = value as Record<string, unknown>;
  if (record['whole'] === true) return true;
  const keys = record['keys'];
  if (Array.isArray(keys)) return keys.every((k) => Array.isArray(k) && k.every((s) => typeof s === 'string'));
  const regions = record['regions'];
  return Array.isArray(regions) && regions.every((r) => typeof r === 'string');
}

/** Parses a manifest; anything malformed yields the empty manifest (a sync rewrites it). */
export function parseManifest(text: string | undefined): BrandSyncManifest {
  if (text === undefined) return EMPTY_MANIFEST;
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return EMPTY_MANIFEST;
  }
  if (typeof raw !== 'object' || raw === null) return EMPTY_MANIFEST;
  const record = raw as Record<string, unknown>;
  const files: Record<string, Ownership> = {};
  const rawFiles = record['files'];
  if (typeof rawFiles === 'object' && rawFiles !== null) {
    for (const [file, ownership] of Object.entries(rawFiles)) if (isOwnership(ownership)) files[file] = ownership;
  }
  const rawDirs = record['dirs'];
  const dirs = Array.isArray(rawDirs) ? rawDirs.filter((d): d is string => typeof d === 'string') : [];
  const releases: Record<string, string> = {};
  const rawReleases = record['releases'];
  if (typeof rawReleases === 'object' && rawReleases !== null) {
    for (const [version, date] of Object.entries(rawReleases)) {
      if (typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date)) releases[version] = date;
    }
  }
  return { files, dirs, releases };
}

export function readManifest(root: string): BrandSyncManifest {
  let text: string | undefined;
  try {
    text = readFileSync(path.join(root, MANIFEST_PATH), 'utf8');
  } catch {
    text = undefined;
  }
  return parseManifest(text);
}

/** Serialized form (Prettier runs over it afterwards). Keys are sorted so the file diffs cleanly. */
export function serializeManifest(manifest: BrandSyncManifest): string {
  const sortedFiles = Object.fromEntries(Object.entries(manifest.files).sort(([a], [b]) => a.localeCompare(b)));
  return `${JSON.stringify(
    {
      '//': `${GENERATED_MARKER}. Written by scripts/brand-sync.ts; lists what it owns.`,
      files: sortedFiles,
      dirs: [...manifest.dirs].sort(),
      releases: manifest.releases,
    },
    null,
    2,
  )}\n`;
}
