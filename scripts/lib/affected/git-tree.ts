/**
 * A commit's tree, read from git without checking it out: what `affected --rev <commit>` and t2.sh measure a change
 * against when the commit is not the working tree (a merge agent gating integ's head from another worktree, and the
 * tests that replay recorded merges: scripts/affected.merges.test.ts).
 */
import { spawnSync } from 'node:child_process';
import { isScanned, type ReadFile } from './graph.ts';

/** Files the selection reads besides the scanned code: anchors, capability tests, manifests. */
const TEXT = /\.(?:ts|tsx|mts|cts|js|jsx|mjs|cjs|json|md|html|css|toml|ya?ml|txt|sh)$/;
/** Larger blobs (generated JSON, snapshots) hold no import the graph follows. */
const MAX_BLOB = 4 * 1024 * 1024;

export interface CommitTree {
  readonly commit: string;
  readonly files: readonly string[];
  readonly read: ReadFile;
}

function git(root: string, args: readonly string[], input?: string): Buffer {
  const result = spawnSync('git', [...args], { cwd: root, input, maxBuffer: 1 << 30 });
  if (result.status !== 0) throw new Error(`git ${args.join(' ')}: ${result.stderr.toString().trim()}`);
  return result.stdout;
}

/** True when `rev` names a commit this repository holds. */
export function hasCommit(root: string, rev: string): boolean {
  return spawnSync('git', ['cat-file', '-e', `${rev}^{commit}`], { cwd: root }).status === 0;
}

export function treeAt(root: string, rev: string): CommitTree {
  const commit = git(root, ['rev-parse', '--verify', `${rev}^{commit}`])
    .toString()
    .trim();
  const listing = git(root, ['ls-tree', '-r', '-z', '-l', commit]).toString('utf8');
  const files: string[] = [];
  const wanted: string[] = [];
  for (const entry of listing.split('\0')) {
    if (entry === '') continue;
    // "<mode> <type> <object> <size>\t<path>"
    const tab = entry.indexOf('\t');
    const [, type, , size] = entry.slice(0, tab).split(/\s+/);
    const file = entry.slice(tab + 1);
    if (type !== 'blob') continue;
    files.push(file);
    if ((isScanned(file) || TEXT.test(file)) && Number(size) <= MAX_BLOB) wanted.push(file);
  }
  const texts = new Map<string, string>();
  if (wanted.length > 0) {
    const out = git(root, ['cat-file', '--batch'], wanted.map((file) => `${commit}:${file}\n`).join(''));
    let at = 0;
    for (const file of wanted) {
      const eol = out.indexOf(0x0a, at);
      const header = out.subarray(at, eol).toString('utf8');
      const size = Number(header.split(' ')[2]);
      if (header.endsWith(' missing') || !Number.isFinite(size)) {
        at = eol + 1;
        continue;
      }
      texts.set(file, out.subarray(eol + 1, eol + 1 + size).toString('utf8'));
      at = eol + 1 + size + 1;
    }
  }
  return { commit, files, read: (file) => texts.get(file) ?? null };
}

/** The files a change touches between two commits (no renames: both sides count). */
export function changedBetween(root: string, base: string, rev: string): string[] {
  const out = git(root, ['diff', '--name-only', '--no-renames', '-z', base, rev]).toString('utf8');
  return [...new Set(out.split('\0').filter((file) => file !== ''))].sort();
}
