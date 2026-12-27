/**
 * A repository AT A COMMIT, read-only (A5.40; DESIGN § 12.1): `git ls-tree -r` and `git cat-file --batch`, never the
 * working tree, so an eval run is reproducible whatever is checked out or edited there. Nothing is written to the
 * repository.
 */
import { spawn, spawnSync } from 'node:child_process';

export interface TreeFile {
  readonly path: string;
  readonly blobSha: string;
  readonly bytes: number;
  /** 160000: a submodule (no content here). */
  readonly mode: string;
}

const git = (repo: string, args: readonly string[]): string => {
  const out = spawnSync('git', ['-C', repo, ...args], { encoding: 'utf8', maxBuffer: 512 * 1024 * 1024 });
  if (out.status !== 0) throw new Error(`git ${args[0] ?? ''} failed: ${out.stderr.trim()}`);
  return out.stdout;
};

/** The full commit id `commit` names (refuses one the repository does not have). */
export const resolveCommit = (repo: string, commit: string): string =>
  git(repo, ['rev-parse', '--verify', `${commit}^{commit}`]).trim();

/** Every tracked file at `commit`, sorted by path (git's order). */
export function treeAt(repo: string, commit: string): TreeFile[] {
  const out = git(repo, ['ls-tree', '-r', '-z', '--long', commit]);
  return out
    .split('\0')
    .filter((line) => line !== '')
    .map((line) => {
      const tab = line.indexOf('\t');
      const [mode = '', , blobSha = '', size = '0'] = line.slice(0, tab).trim().split(/\s+/);
      return { mode, blobSha, bytes: size === '-' ? 0 : Number(size), path: line.slice(tab + 1) };
    });
}

/** Whether `path` exists at `commit`. */
export function existsAt(repo: string, commit: string, path: string): boolean {
  return spawnSync('git', ['-C', repo, 'cat-file', '-e', `${commit}:${path}`]).status === 0;
}

/** The file's text at `commit` (null when it is absent). */
export function textAt(repo: string, commit: string, path: string): string | null {
  const out = spawnSync('git', ['-C', repo, 'show', `${commit}:${path}`], { maxBuffer: 256 * 1024 * 1024 });
  return out.status === 0 ? out.stdout.toString('utf8') : null;
}

/**
 * The bytes of many blobs through one `git cat-file --batch` (fast for tens of thousands of files), in the order
 * asked. A missing blob is null.
 */
export async function blobsOf(repo: string, shas: readonly string[]): Promise<(Buffer | null)[]> {
  const child = spawn('git', ['-C', repo, 'cat-file', '--batch'], { stdio: ['pipe', 'pipe', 'inherit'] });
  const out: (Buffer | null)[] = [];
  let pending = Buffer.alloc(0);
  let need: number | null = null;
  const done = new Promise<void>((resolve, reject) => {
    child.stdout.on('data', (chunk: Buffer) => {
      pending = Buffer.concat([pending, chunk]);
      for (;;) {
        if (need === null) {
          const nl = pending.indexOf(0x0a);
          if (nl < 0) break;
          const header = pending.subarray(0, nl).toString('utf8');
          pending = pending.subarray(nl + 1);
          if (header.endsWith(' missing')) {
            out.push(null);
            continue;
          }
          need = Number(header.split(' ')[2] ?? '0');
        }
        if (pending.length < need + 1) break;
        out.push(Buffer.from(pending.subarray(0, need)));
        pending = pending.subarray(need + 1);
        need = null;
      }
      if (out.length === shas.length) resolve();
    });
    child.on('error', reject);
    child.on('close', () => {
      if (out.length === shas.length) resolve();
      else reject(new Error(`git cat-file answered ${String(out.length)} of ${String(shas.length)} blobs`));
    });
  });
  if (shas.length === 0) {
    child.stdin.end();
    return [];
  }
  child.stdin.end(`${shas.join('\n')}\n`);
  await done;
  return out;
}
