/**
 * What a branch changed against its base, for the review view (A2b.10; DESIGN § Lanes › The lanes view): the
 * commits since the merge base (with the session that wrote each, from its `Cuck-Session` trailer) and each changed
 * file with its line counts and a bounded patch. Read only; reached through `CuckGitService.compare`.
 */
import type { MergeOps } from './merge.ts';

export type ComparedFileStatus = 'added' | 'modified' | 'deleted' | 'renamed';

export interface ComparedCommit {
  readonly sha: string;
  readonly subject: string;
  readonly author: string;
  readonly at: string;
  readonly sessionId: string | null;
}

export interface ComparedFile {
  readonly path: string;
  readonly previousPath: string | null;
  readonly status: ComparedFileStatus;
  /** Null for a binary file. */
  readonly additions: number | null;
  readonly deletions: number | null;
  /** The unified diff, cut at `MAX_PATCH_BYTES` (then `truncated`); empty past `MAX_PATCHED_FILES`. */
  readonly patch: string;
  readonly truncated: boolean;
}

export interface Comparison {
  readonly mergeBase: string;
  readonly head: string;
  readonly commits: readonly ComparedCommit[];
  readonly files: readonly ComparedFile[];
}

export const MAX_COMMITS = 200;
export const MAX_PATCHED_FILES = 100;
export const MAX_PATCH_BYTES = 64 * 1024;

const STATUS: Readonly<Record<string, ComparedFileStatus>> = { A: 'added', M: 'modified', D: 'deleted', R: 'renamed' };

/** `--name-status -z -M`: `S\0path\0` or `Rnnn\0old\0new\0`. */
function nameStatus(raw: string): { path: string; previousPath: string | null; status: ComparedFileStatus }[] {
  const parts = raw.split('\0');
  const out: { path: string; previousPath: string | null; status: ComparedFileStatus }[] = [];
  for (let i = 0; i < parts.length;) {
    const code = parts[i] ?? '';
    if (code === '') break;
    const status = STATUS[code[0] ?? ''] ?? 'modified';
    if (status === 'renamed' || code.startsWith('C')) {
      out.push({ path: parts[i + 2] ?? '', previousPath: parts[i + 1] ?? null, status: 'renamed' });
      i += 3;
    } else {
      out.push({ path: parts[i + 1] ?? '', previousPath: null, status });
      i += 2;
    }
  }
  return out;
}

/** `--numstat -z -M`: `a\td\tpath\0` or `a\td\t\0old\0new\0`; `-` counts for a binary file. */
function numstat(raw: string): Map<string, { additions: number | null; deletions: number | null }> {
  const parts = raw.split('\0');
  const out = new Map<string, { additions: number | null; deletions: number | null }>();
  for (let i = 0; i < parts.length;) {
    const entry = parts[i] ?? '';
    if (entry === '') break;
    const [add = '-', del = '-', path = ''] = entry.split('\t');
    const counts = { additions: add === '-' ? null : Number(add), deletions: del === '-' ? null : Number(del) };
    if (path === '') {
      out.set(parts[i + 2] ?? '', counts);
      i += 3;
    } else {
      out.set(path, counts);
      i += 1;
    }
  }
  return out;
}

export async function compare(ops: MergeOps, base: string, head: string): Promise<Comparison> {
  const root = ops.repoRoot;
  const headSha = (await ops.git(root, ['rev-parse', '--verify', `${head}^{commit}`])).trim();
  const mergeBase = (await ops.git(root, ['merge-base', base, headSha])).trim();
  const log = await ops.git(root, [
    'log',
    `--max-count=${String(MAX_COMMITS)}`,
    '--format=%H%x1f%an%x1f%aI%x1f%s%x1f%(trailers:key=Cuck-Session,valueonly,separator=%x2c)%x1e',
    `${mergeBase}..${headSha}`,
  ]);
  const commits = log
    .split('\x1e')
    .map((record) => record.trim())
    .filter(Boolean)
    .map((record): ComparedCommit => {
      const [sha = '', author = '', at = '', subject = '', session = ''] = record.split('\x1f');
      const first = session.split(',')[0]?.trim() ?? '';
      return { sha, author, at, subject, sessionId: first === '' ? null : first };
    });
  const statuses = nameStatus(await ops.git(root, ['diff', '--name-status', '-z', '-M', mergeBase, headSha]));
  const counts = numstat(await ops.git(root, ['diff', '--numstat', '-z', '-M', mergeBase, headSha]));
  const files: ComparedFile[] = [];
  for (const [n, entry] of statuses.entries()) {
    let patch = '';
    if (n < MAX_PATCHED_FILES) {
      const paths = entry.previousPath === null ? [entry.path] : [entry.previousPath, entry.path];
      patch = await ops.git(root, ['diff', '-M', mergeBase, headSha, '--', ...paths]);
    }
    const truncated = Buffer.byteLength(patch) > MAX_PATCH_BYTES;
    const count = counts.get(entry.path) ?? { additions: null, deletions: null };
    files.push({
      ...entry,
      ...count,
      patch: truncated ? Buffer.from(patch).subarray(0, MAX_PATCH_BYTES).toString('utf8') : patch,
      truncated,
    });
  }
  return { mergeBase, head: headSha, commits, files };
}
