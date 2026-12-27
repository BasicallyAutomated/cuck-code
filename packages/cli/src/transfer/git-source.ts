/**
 * The source a transfer imports, from git: the folder's LAST COMMIT (HEAD), the way `git archive HEAD` would pack it,
 * so what lands on the server is exactly what was committed, never a half-edited working tree or a file nobody
 * meant to share. Read with `git ls-tree` and `git cat-file --batch` rather than `git archive` itself, for two
 * reasons: the import refuses a whole archive with a symlink in it (server/features/imports/zip.ts), and git's zip
 * keeps symlinks; and the size is known from the tree before any blob is read. Symlinks and submodules stay behind.
 *
 * A folder that is no git work tree, or one with no commit yet, answers null: the caller walks the folder instead.
 */
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';

const run = promisify(execFile);

export interface HeadFile {
  readonly name: string;
  readonly data: Buffer;
  /** The Unix mode the zip records: a regular file, executable when HEAD says 100755. */
  readonly mode: number;
}

export interface HeadSource {
  readonly files: readonly HeadFile[];
  /** The working tree differs from HEAD (changed, staged or untracked files): those stay behind. */
  readonly uncommitted: boolean;
}

export interface HeadBounds {
  readonly maxFiles: number;
  readonly maxBytes: number;
}

/** The tree's bounds were passed: the caller says how to bring a folder that large in. */
export class HeadTooLarge extends Error {
  override readonly name = 'HeadTooLarge';
}

async function git(root: string, args: readonly string[]): Promise<string | null> {
  try {
    const { stdout } = await run('git', ['-C', root, ...args], { maxBuffer: 256 * 1024 ** 2, encoding: 'utf8' });
    return stdout;
  } catch {
    return null;
  }
}

interface TreeBlob {
  readonly name: string;
  readonly oid: string;
  readonly size: number;
  readonly executable: boolean;
}

/** `git ls-tree -r -z -l` lines, regular files only (mode 100644 / 100755). */
function blobsOf(listing: string): TreeBlob[] {
  const out: TreeBlob[] = [];
  for (const record of listing.split('\0')) {
    if (record === '') continue;
    const tab = record.indexOf('\t');
    const [mode, type, oid, size] = record.slice(0, tab).split(/\s+/);
    if (type !== 'blob' || (mode !== '100644' && mode !== '100755') || oid === undefined) continue;
    out.push({ name: record.slice(tab + 1), oid, size: Number(size), executable: mode === '100755' });
  }
  return out;
}

/** The blobs' contents, in order, through one `git cat-file --batch`. */
function readBlobs(root: string, blobs: readonly TreeBlob[]): Promise<Buffer[]> {
  return new Promise((resolve, reject) => {
    const child = spawn('git', ['-C', root, 'cat-file', '--batch'], { stdio: ['pipe', 'pipe', 'ignore'] });
    const chunks: Buffer[] = [];
    child.stdout.on('data', (chunk: Buffer) => chunks.push(chunk));
    child.once('error', reject);
    child.once('close', (code) => {
      if (code !== 0) {
        reject(new Error(`git cat-file exited ${String(code)}`));
        return;
      }
      const all = Buffer.concat(chunks);
      const out: Buffer[] = [];
      let at = 0;
      for (const blob of blobs) {
        const newline = all.indexOf(0x0a, at);
        const header = all.subarray(at, newline).toString('utf8').split(' ');
        const size = Number(header[2]);
        if (header[0] !== blob.oid || !Number.isInteger(size)) {
          reject(new Error('git cat-file answered out of order'));
          return;
        }
        out.push(Buffer.from(all.subarray(newline + 1, newline + 1 + size)));
        at = newline + 1 + size + 1;
      }
      resolve(out);
    });
    child.stdin.end(blobs.map((blob) => `${blob.oid}\n`).join(''));
  });
}

/** The folder's HEAD as files (paths relative to the folder), or null when it has no commit to read. */
export async function headSource(root: string, bounds: HeadBounds): Promise<HeadSource | null> {
  const inside = await git(root, ['rev-parse', '--is-inside-work-tree']);
  if (inside?.trim() !== 'true') return null;
  if ((await git(root, ['rev-parse', '--verify', '--quiet', 'HEAD^{commit}'])) === null) return null;
  const prefix = (await git(root, ['rev-parse', '--show-prefix']))?.trim() ?? '';
  const listing = await git(root, ['ls-tree', '-r', '-z', '-l', `HEAD:${prefix}`]);
  if (listing === null) return null;
  const blobs = blobsOf(listing);
  const bytes = blobs.reduce((sum, blob) => sum + blob.size, 0);
  if (blobs.length > bounds.maxFiles || bytes > bounds.maxBytes) throw new HeadTooLarge();
  const data = await readBlobs(root, blobs);
  const status = await git(root, ['status', '--porcelain', '--untracked-files=normal', '--', '.']);
  return {
    files: blobs.map((blob, index) => ({
      name: blob.name,
      data: data[index] ?? Buffer.alloc(0),
      mode: blob.executable ? 0o100755 : 0o100644,
    })),
    uncommitted: status !== null && status.trim() !== '',
  };
}
