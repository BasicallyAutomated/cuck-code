/**
 * An SSH machine's files over SFTP (docs/architecture/ssh-machines.md § Files): the folder the machine was added with
 * (or one inside it) is the root, with the symlink half of confinement done here exactly as the Node host does it
 * (packages/tool-host/src/node/fs.ts): every path is resolved component by component with `lstat` and `readlink`, a
 * link followed where the operation follows links, its target resolved as the kernel would, and the result must stay
 * under the root's real path or the call fails `outside_root`. A dangling link is resolved too, so writing through
 * `link → /etc/x` is refused rather than creating `/etc/x`.
 *
 * Known limit (the same as the Node host's, and wider): the check and the operation are two round trips, so a
 * process ON the machine renaming things in between is not stopped. At Direct the login user can reach the same
 * files with a command anyway; the host guards the model, not a hostile local process.
 */
import path from 'node:path';
import type { FileEntryWithStats, SFTPWrapper, Stats } from 'ssh2';
import type { FsDirent, FsStat, HostFileSystem } from '../../../../packages/tool-host/src/host/types.ts';
import { ToolFailure } from '../../../../packages/tool-host/src/protocol/errors.ts';
import type { FsEntryKind } from '../../../../packages/tool-host/src/protocol/tools.ts';

const posix = path.posix;
const MAX_HOPS = 40;
/** SFTP status codes (draft-ietf-secsh-filexfer-02 § 7). */
const NO_SUCH_FILE = 2;
const PERMISSION_DENIED = 3;
const S_IFMT = 0o170000;
const S_IFDIR = 0o040000;
const S_IFREG = 0o100000;
const S_IFLNK = 0o120000;

const codeOf = (error: unknown): number | undefined => {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === 'number' ? code : undefined;
};

function kindOfMode(mode: number): FsEntryKind {
  const type = mode & S_IFMT;
  if (type === S_IFLNK) return 'symlink';
  if (type === S_IFDIR) return 'dir';
  if (type === S_IFREG) return 'file';
  return 'other';
}

const toStat = (stats: Stats): FsStat => {
  const kind = kindOfMode(stats.mode);
  return { kind, size: kind === 'file' ? stats.size : 0, mtimeMs: stats.mtime * 1000 };
};

/** One SFTP call as a promise. */
function call<T>(run: (done: (error: Error | undefined, value: T) => void) => void): Promise<T> {
  return new Promise((resolve, reject) => {
    run((error, value) => {
      // ssh2 answers success with undefined or null, whatever its types say.
      const failure: unknown = error;
      if (failure instanceof Error) reject(failure);
      else resolve(value);
    });
  });
}

function ioFailure(error: unknown, what: string): never {
  const code = codeOf(error);
  if (code === NO_SUCH_FILE) throw new ToolFailure('not_found', `no such ${what}`);
  if (code === PERMISSION_DENIED) throw new ToolFailure('io_error', 'permission denied on the machine');
  if (error instanceof ToolFailure) throw error;
  throw new ToolFailure('io_error', error instanceof Error ? error.message : 'the machine refused the operation');
}

export interface SshFsOptions {
  /** Removes a directory tree (`rm -rf` on the machine; SFTP has no recursive remove). Absolute, confined path. */
  readonly removeTree?: (absolute: string) => Promise<void>;
}

export class SshFs implements HostFileSystem {
  /** The root's real path on the machine (symlinks in it resolved once, at creation). */
  readonly root: string;
  readonly #sftp: SFTPWrapper;
  readonly #options: SshFsOptions;

  private constructor(sftp: SFTPWrapper, root: string, options: SshFsOptions) {
    this.#sftp = sftp;
    this.root = root;
    this.#options = options;
  }

  /** The root, resolved on the machine; refused unless it is an existing directory there. */
  static async create(sftp: SFTPWrapper, root: string, options: SshFsOptions = {}): Promise<SshFs> {
    if (!root.startsWith('/')) throw new ToolFailure('invalid_input', 'the folder is an absolute path on the machine');
    const real = await call<string>((done) => {
      sftp.realpath(root, done);
    }).catch((error: unknown) => ioFailure(error, 'folder'));
    const stats = await call<Stats>((done) => {
      sftp.stat(real, done);
    }).catch((error: unknown) => ioFailure(error, 'folder'));
    if (kindOfMode(stats.mode) !== 'dir') throw new ToolFailure('not_a_directory', 'the folder is not a directory');
    return new SshFs(sftp, posix.normalize(real), options);
  }

  #inside(abs: string): boolean {
    return abs === this.root || abs.startsWith(this.root === '/' ? '/' : `${this.root}/`);
  }

  async #lstatRaw(abs: string): Promise<Stats | null> {
    try {
      return await call<Stats>((done) => {
        this.#sftp.lstat(abs, done);
      });
    } catch (error) {
      // A missing entry, or a path through a file (sftp-server answers ENOTDIR as no such file or a failure).
      if (codeOf(error) === NO_SUCH_FILE || codeOf(error) === 4) return null;
      throw error;
    }
  }

  /** Resolves `rel` under the root, following links (the final one only when `followFinal`). */
  async #resolve(rel: string, followFinal: boolean): Promise<string> {
    const pending = rel === '.' ? [] : rel.split('/');
    let current = this.root;
    let hops = 0;
    let missing = false;
    while (pending.length > 0) {
      const segment = pending.shift() ?? '';
      if (segment === '' || segment === '.') continue;
      if (segment === '..') {
        current = posix.dirname(current);
        continue;
      }
      const next = posix.join(current, segment);
      if (missing) {
        current = next;
        continue;
      }
      const stats = await this.#lstatRaw(next);
      if (stats === null) {
        missing = true;
        current = next;
        continue;
      }
      const kind = kindOfMode(stats.mode);
      if (kind === 'symlink' && (pending.length > 0 || followFinal)) {
        hops += 1;
        if (hops > MAX_HOPS) throw new ToolFailure('outside_root', 'too many symlink hops');
        const target = await call<string>((done) => {
          this.#sftp.readlink(next, done);
        });
        if (target.startsWith('/')) {
          current = '/';
          pending.unshift(...target.slice(1).split('/'));
        } else pending.unshift(...target.split('/'));
        continue;
      }
      if (kind !== 'dir' && pending.length > 0) throw new ToolFailure('not_a_directory', 'not a directory');
      current = next;
    }
    return current;
  }

  /** The confined absolute path: the entry itself (`followFinal` false) or what it points to. */
  async #path(rel: string, followFinal: boolean): Promise<string> {
    if (followFinal || rel === '.') {
      const abs = await this.#resolve(rel, true);
      if (!this.#inside(abs)) throw new ToolFailure('outside_root', 'the path resolves outside the project root');
      return abs;
    }
    const slash = rel.lastIndexOf('/');
    const parent = await this.#resolve(slash < 0 ? '.' : rel.slice(0, slash), true);
    if (!this.#inside(parent)) throw new ToolFailure('outside_root', 'the path resolves outside the project root');
    return posix.join(parent, rel.slice(slash + 1));
  }

  async lstat(rel: string): Promise<FsStat | null> {
    const abs = await this.#path(rel, false);
    const stats = await this.#lstatRaw(abs);
    return stats === null ? null : toStat(stats);
  }

  async stat(rel: string): Promise<FsStat | null> {
    let abs: string;
    try {
      abs = await this.#path(rel, true);
    } catch (error) {
      if (error instanceof ToolFailure && error.error.code === 'not_a_directory') return null;
      throw error;
    }
    const stats = await this.#lstatRaw(abs);
    return stats === null ? null : toStat(stats);
  }

  async readFile(rel: string): Promise<Uint8Array> {
    const abs = await this.#path(rel, true);
    const stats = await this.#lstatRaw(abs);
    if (stats === null) throw new ToolFailure('not_found', 'no such file');
    if (kindOfMode(stats.mode) === 'dir') throw new ToolFailure('is_a_directory', 'is a directory');
    const data = await call<Buffer>((done) => {
      this.#sftp.readFile(abs, done);
    }).catch((error: unknown) => ioFailure(error, 'file'));
    return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  }

  async readRange(rel: string, offset: number, length: number): Promise<Uint8Array> {
    return (await this.readFile(rel)).subarray(offset, offset + length);
  }

  async writeFile(rel: string, data: Uint8Array, options: { readonly createDirs: boolean }): Promise<void> {
    const abs = await this.#path(rel, true);
    const parent = posix.dirname(abs);
    if (options.createDirs) await this.#mkdirs(parent);
    const existing = await this.#lstatRaw(abs);
    if (existing !== null && kindOfMode(existing.mode) === 'dir')
      throw new ToolFailure('is_a_directory', 'is a directory');
    if ((await this.#lstatRaw(parent)) === null)
      throw new ToolFailure('not_found', 'the parent directory does not exist');
    await call<undefined>((done) => {
      this.#sftp.writeFile(abs, Buffer.from(data.buffer, data.byteOffset, data.byteLength), (error) => {
        done(error ?? undefined, undefined);
      });
    }).catch((error: unknown) => ioFailure(error, 'parent directory'));
  }

  async readDir(rel: string): Promise<FsDirent[]> {
    const abs = await this.#path(rel, true);
    const entries = await call<FileEntryWithStats[]>((done) => {
      this.#sftp.readdir(abs, done);
    }).catch((error: unknown) => ioFailure(error, 'directory'));
    return entries
      .filter((entry) => entry.filename !== '.' && entry.filename !== '..')
      .map((entry) => ({ name: entry.filename, kind: kindOfMode(entry.attrs.mode) }));
  }

  /** Every missing directory down to `abs` (already confined). */
  async #mkdirs(abs: string): Promise<void> {
    const missing: string[] = [];
    let current = abs;
    while (current !== '/' && (await this.#lstatRaw(current)) === null) {
      missing.unshift(current);
      current = posix.dirname(current);
    }
    for (const dir of missing) {
      await call<undefined>((done) => {
        this.#sftp.mkdir(dir, (error) => {
          done(error ?? undefined, undefined);
        });
      }).catch(async (error: unknown) => {
        // Made meanwhile by someone else: fine.
        if ((await this.#lstatRaw(dir)) === null) ioFailure(error, 'directory');
      });
    }
  }

  async mkdir(rel: string): Promise<void> {
    await this.#mkdirs(await this.#path(rel, true));
  }

  async rename(from: string, to: string): Promise<void> {
    const source = await this.#path(from, false);
    const target = await this.#path(to, false);
    await call<undefined>((done) => {
      // OpenSSH's posix-rename extension: replaces an existing target, as rename(2) does.
      this.#sftp.ext_openssh_rename(source, target, (error) => {
        done(error ?? undefined, undefined);
      });
    }).catch((error: unknown) => ioFailure(error, 'file'));
  }

  async remove(rel: string, options: { readonly recursive: boolean }): Promise<void> {
    const abs = await this.#path(rel, false);
    const stats = await this.#lstatRaw(abs);
    if (stats === null) throw new ToolFailure('not_found', 'no such file');
    if (kindOfMode(stats.mode) !== 'dir') {
      await call<undefined>((done) => {
        this.#sftp.unlink(abs, (error) => {
          done(error ?? undefined, undefined);
        });
      }).catch((error: unknown) => ioFailure(error, 'file'));
      return;
    }
    if (abs === this.root) throw new ToolFailure('invalid_input', 'the project root is not removed');
    if (options.recursive) {
      if (this.#options.removeTree === undefined) throw new ToolFailure('unsupported', 'no recursive remove here');
      await this.#options.removeTree(abs);
      return;
    }
    await call<undefined>((done) => {
      this.#sftp.rmdir(abs, (error) => {
        done(error ?? undefined, undefined);
      });
    }).catch((error: unknown) => ioFailure(error, 'directory'));
  }

  async linkInside(rel: string): Promise<boolean> {
    try {
      await this.#path(rel, true);
      return true;
    } catch {
      return false;
    }
  }

  /** Absolute path of a confined directory (for running commands in it). */
  async directory(rel: string): Promise<string> {
    return this.#path(rel, true);
  }

  /** A path a runner printed → root-relative (undefined when outside). */
  relativize(printed: string, cwd = '.'): string | undefined {
    const cleaned = printed.replace(/^file:\/\//, '');
    const abs = cleaned.startsWith('/') ? cleaned : posix.join(this.root, cwd, cleaned);
    const relative = posix.relative(this.root, posix.normalize(abs));
    if (relative === '' || relative.startsWith('..') || relative.startsWith('/')) return undefined;
    return relative;
  }
}
