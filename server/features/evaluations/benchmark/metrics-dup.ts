/**
 * New duplication in the agent's change (A5.43; docs/architecture/quality-program.md § The benchmark): lines the
 * agent ADDED that repeat code already in the repository (or repeat each other), the GitClear signal (copied code
 * up about 8x with AI assistance, moved code down). A clone is a window of `WINDOW` consecutive meaningful lines
 * (trimmed, whitespace folded, comments and lines shorter than 8 characters dropped) whose fingerprint appears
 * elsewhere; each added line inside such a window counts once.
 *
 * Built here rather than through jscpd or `pylint --duplicate-code`: no new dependency, one rule for every language
 * the corpus holds (TypeScript, JavaScript, Python), deterministic, and cheap enough for every attempt. The twin's
 * path is named, so a report can say "use the existing helper in X".
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { git } from './isolation.ts';
import type { FilePatch } from './metrics-diff.ts';
import { isNoisePath, isTestPath } from './repo-tasks.ts';

export const WINDOW = 6;
const MIN_LINE = 8;
const MAX_INDEX_BYTES = 64 * 1024 * 1024;
const CODE = /\.(m?[jt]sx?|cjs|py|rs|go|java|kt|cs|cpp|cc|c|h|hpp)$/;

const normal = (line: string): string | null => {
  const text = line.trim().replace(/\s+/g, ' ');
  if (text.length < MIN_LINE) return null;
  if (/^(\/\/|#|\*|\/\*)/.test(text)) return null;
  return text;
};

const fingerprints = (lines: readonly string[]): string[] => {
  const kept = lines.map(normal).filter((line): line is string => line !== null);
  const out: string[] = [];
  for (let at = 0; at + WINDOW <= kept.length; at += 1) out.push(kept.slice(at, at + WINDOW).join('\n'));
  return out;
};

export interface Clone {
  readonly path: string;
  /** Where else the same lines are (the first twin found). */
  readonly twin: string;
  readonly lines: number;
}

export interface Duplication {
  /** Added lines that sit in a clone window. */
  readonly duplicatedLines: number;
  /** The share of the agent's added code lines that are duplicates (null with none added). */
  readonly share: number | null;
  readonly clones: readonly Clone[];
}

/** The folders a change lives in (its files' and the reference's, up to two levels): indexed first. */
const homesOf = (files: readonly string[]): string[] => [
  ...new Set(
    files.flatMap((file) => {
      const parts = file.split('/').slice(0, -1);
      return [parts.slice(0, 2).join('/'), parts.join('/')].filter((home) => home !== '');
    }),
  ),
];

/**
 * The duplication the agent's `patches` add to the tree at `dir`: added windows that match a window of any other
 * tracked code file (as it is now) or another added window. Files changed by the agent are indexed from their
 * untouched lines only, so a change is never its own twin. Test files are not counted as duplicating (a request for
 * tests repeats their scaffolding by nature), though they stand as twins. The index reads the change's own folders
 * (and `near`, the reference's files) first, so the byte cap never leaves out the twins most likely to matter.
 */
export async function newDuplication(
  dir: string,
  patches: readonly FilePatch[],
  near: readonly string[] = [],
): Promise<Duplication> {
  const changed = new Map(patches.map((patch) => [patch.path, patch]));
  const added = patches
    .filter(
      (patch) =>
        patch.status !== 'deleted' && CODE.test(patch.path) && !isNoisePath(patch.path) && !isTestPath(patch.path),
    )
    .map((patch) => ({ path: patch.path, hunks: patch.hunks.map((hunk) => hunk.added) }));
  const totalAdded = added.reduce(
    (sum, file) => sum + file.hunks.reduce((inner, lines) => inner + lines.filter((l) => normal(l) !== null).length, 0),
    0,
  );
  if (totalAdded === 0) return { duplicatedLines: 0, share: null, clones: [] };
  const index = new Map<string, string>();
  // Deepest first: a file in the change's own folder before one elsewhere in its package.
  const homes = homesOf([...patches.map((patch) => patch.path), ...near]).sort(
    (a, b) => b.split('/').length - a.split('/').length,
  );
  const closeness = (file: string): number => {
    const at = homes.findIndex((home) => file.startsWith(`${home}/`));
    return at === -1 ? homes.length : at;
  };
  const files = (await git(dir, ['ls-files', '-z']))
    .split('\0')
    .filter((file) => CODE.test(file) && !isNoisePath(file))
    .map((file, order) => ({ file, order, close: closeness(file) }))
    .sort((a, b) => a.close - b.close || a.order - b.order)
    .map((entry) => entry.file);
  let bytes = 0;
  for (const file of files) {
    if (bytes > MAX_INDEX_BYTES) break;
    const text = await readFile(path.join(dir, file), 'utf8').catch(() => '');
    bytes += text.length;
    let lines = text.split('\n');
    const own = changed.get(file);
    if (own !== undefined) {
      // Only the lines the agent did not add stand as possible twins.
      const mine = new Set(own.hunks.flatMap((hunk) => hunk.added));
      lines = lines.filter((line) => !mine.has(line));
    }
    for (const print of fingerprints(lines)) if (!index.has(print)) index.set(print, file);
  }
  const clones: Clone[] = [];
  let duplicatedLines = 0;
  const seenAdded = new Map<string, string>();
  for (const file of added)
    for (const lines of file.hunks) {
      const kept = lines.map(normal).filter((line): line is string => line !== null);
      const hit = new Set<number>();
      let twin: string | null = null;
      for (let at = 0; at + WINDOW <= kept.length; at += 1) {
        const print = kept.slice(at, at + WINDOW).join('\n');
        const where = index.get(print) ?? seenAdded.get(print) ?? null;
        if (where !== null) {
          twin ??= where;
          for (let line = at; line < at + WINDOW; line += 1) hit.add(line);
        }
        if (!seenAdded.has(print)) seenAdded.set(print, file.path);
      }
      if (hit.size > 0 && twin !== null) {
        duplicatedLines += hit.size;
        clones.push({ path: file.path, twin, lines: hit.size });
      }
    }
  return { duplicatedLines, share: duplicatedLines / totalAdded, clones };
}
