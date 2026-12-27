/**
 * Whether a project's checkout moved since its index was built (docs/architecture/knowledge-index.md › Jobs): HEAD
 * (`git rev-parse`, a few ms) against the state's `head_commit`, AND the uncommitted state's fingerprint
 * (./enumerate.ts › fingerprintOf: git status plus the dirty paths' sizes and mtimes; a folder project: every file's)
 * against its `dirty_hash`, so an edit an agent has not committed yet is seen. Checked at most every FRESHNESS_MS
 * per base. A search answers from the index either way; a moved checkout is reported `stale` and a changed-files run
 * is queued.
 */
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fingerprintOf } from './enumerate.ts';

const run = promisify(execFile);
const FRESHNESS_MS = 10_000;

export interface Checkout {
  readonly head: string | null;
  /** The uncommitted state's fingerprint ('' when clean). */
  readonly dirty: string;
}

const checked = new Map<string, { readonly at: number; readonly checkout: Checkout }>();

/** HEAD of the checkout at `dir`, or null (not git, no commit). */
async function headNow(dir: string): Promise<string | null> {
  return run('git', ['-C', dir, 'rev-parse', '--verify', '-q', 'HEAD'], {
    encoding: 'utf8',
    env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' },
  })
    .then((out) => out.stdout.trim() || null)
    .catch(() => null);
}

/**
 * The checkout at `dir` (HEAD and the uncommitted fingerprint), at most once per FRESHNESS_MS per key. `kind`: how
 * the index read it (the state's `root_kind`).
 */
export async function checkoutOf(
  key: string,
  dir: string,
  kind: 'git' | 'folder',
  dataFolder: string | null,
  now = Date.now(),
): Promise<Checkout> {
  const last = checked.get(key);
  if (last !== undefined && now - last.at < FRESHNESS_MS) return last.checkout;
  const head = kind === 'git' ? await headNow(dir) : null;
  const { dirty } = await fingerprintOf(dir, kind, { dataFolder }).catch(() => ({ dirty: '' }));
  const checkout = { head, dirty };
  checked.set(key, { at: now, checkout });
  return checkout;
}

/** Forgets the last check of `key` (a run just finished: the next search asks git again). */
export function forgetHead(key: string): void {
  checked.delete(key);
}
