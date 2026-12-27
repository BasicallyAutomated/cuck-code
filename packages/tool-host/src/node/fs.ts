/**
 * The Node host's file system: the project root on disk, with the symlink half of confinement. Every path is
 * resolved component by component (lstat, readlink — never trusting the OS to follow a link for us): a link is
 * followed where the operation follows links, its target resolved like the kernel would, and the result must stay
 * under the root's real path, or the call fails with `outside_root`. A dangling link is resolved too, so writing
 * through `link → /etc/x` is refused rather than creating `/etc/x`. Writes open the resolved path with
 * O_NOFOLLOW where the platform has it, so a link swapped in after the check is not followed either.
 *
 * Known limit (documented in docs/coding-architecture.md): another process racing renames inside the project
 * between the check and the operation is out of scope; the host guards the model, not a hostile local process.
 */
import { constants } from 'node:fs';
import * as fsp from 'node:fs/promises';
import path from 'node:path';
import { ToolFailure } from '../protocol/errors.ts';
import type { FsEntryKind } from '../protocol/tools.ts';
import type { FsDirent, FsStat, HostFileSystem } from '../host/types.ts';

const MAX_HOPS = 40;
const MISSING = new Set(['ENOENT', 'ENOTDIR']);

function errnoOf(error: unknown): string | undefined {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === 'string' ? code : undefined;
}

function kindOf(stat: { isFile(): boolean; isDirectory(): boolean; isSymbolicLink(): boolean }): FsEntryKind {
  if (stat.isSymbolicLink()) return 'symlink';
  if (stat.isDirectory()) return 'dir';
  if (stat.isFile()) return 'file';
  return 'other';
}

export class NodeFs implements HostFileSystem {
  /** The root's real path (symlinks in it resolved once, at creation). */
  readonly root: string;

  private constructor(root: string) {
    this.root = root;
  }

  static async create(root: string): Promise<NodeFs> {
    const real = await fsp.realpath(path.resolve(root));
    const stat = await fsp.stat(real);
    if (!stat.isDirectory()) throw new Error(`tool host root is not a directory: ${root}`);
    return new NodeFs(real);
  }

  #inside(abs: string): boolean {
    return abs === this.root || abs.startsWith(this.root.endsWith(path.sep) ? this.root : this.root + path.sep);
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
        current = path.dirname(current);
        continue;
      }
      const next = path.join(current, segment);
      if (missing) {
        current = next;
        continue;
      }
      let stat;
      try {
        stat = await fsp.lstat(next);
      } catch (error) {
        if (!MISSING.has(errnoOf(error) ?? '')) throw error;
        missing = true;
        current = next;
        continue;
      }
      if (stat.isSymbolicLink() && (pending.length > 0 || followFinal)) {
        hops += 1;
        if (hops > MAX_HOPS) throw new ToolFailure('outside_root', 'too many symlink hops');
        const target = await fsp.readlink(next);
        if (path.isAbsolute(target)) {
          const parsed = path.parse(target);
          current = parsed.root;
          pending.unshift(...target.slice(parsed.root.length).split(/[\\/]/));
        } else pending.unshift(...target.split(/[\\/]/));
        continue;
      }
      if (!stat.isDirectory() && pending.length > 0) throw new ToolFailure('not_a_directory', 'not a directory');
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
    return path.join(parent, rel.slice(slash + 1));
  }

  async lstat(rel: string): Promise<FsStat | null> {
    const abs = await this.#path(rel, false);
    try {
      const stat = await fsp.lstat(abs);
      return { kind: kindOf(stat), size: stat.isFile() ? stat.size : 0, mtimeMs: Math.round(stat.mtimeMs) };
    } catch (error) {
      if (MISSING.has(errnoOf(error) ?? '')) return null;
      throw error;
    }
  }

  async stat(rel: string): Promise<FsStat | null> {
    let abs: string;
    try {
      abs = await this.#path(rel, true);
    } catch (error) {
      if (error instanceof ToolFailure && error.error.code === 'not_a_directory') return null;
      throw error;
    }
    try {
      const stat = await fsp.stat(abs);
      return { kind: kindOf(stat), size: stat.isFile() ? stat.size : 0, mtimeMs: Math.round(stat.mtimeMs) };
    } catch (error) {
      if (MISSING.has(errnoOf(error) ?? '')) return null;
      throw error;
    }
  }

  async readFile(rel: string): Promise<Uint8Array> {
    const abs = await this.#path(rel, true);
    try {
      return new Uint8Array(await fsp.readFile(abs));
    } catch (error) {
      if (errnoOf(error) === 'EISDIR') throw new ToolFailure('is_a_directory', 'is a directory');
      if (MISSING.has(errnoOf(error) ?? '')) throw new ToolFailure('not_found', 'no such file');
      throw error;
    }
  }

  async readRange(rel: string, offset: number, length: number): Promise<Uint8Array> {
    const abs = await this.#path(rel, true);
    const nofollow = (constants as { O_NOFOLLOW?: number }).O_NOFOLLOW ?? 0;
    let handle: fsp.FileHandle | undefined;
    try {
      handle = await fsp.open(abs, constants.O_RDONLY | nofollow);
      const buffer = new Uint8Array(length);
      const { bytesRead } = await handle.read(buffer, 0, length, offset);
      return buffer.subarray(0, bytesRead);
    } catch (error) {
      if (errnoOf(error) === 'ELOOP') throw new ToolFailure('outside_root', 'the file is a symlink');
      if (errnoOf(error) === 'EISDIR') throw new ToolFailure('is_a_directory', 'is a directory');
      if (MISSING.has(errnoOf(error) ?? '')) throw new ToolFailure('not_found', 'no such file');
      throw error;
    } finally {
      await handle?.close();
    }
  }

  async writeFile(rel: string, data: Uint8Array, options: { readonly createDirs: boolean }): Promise<void> {
    const abs = await this.#path(rel, true);
    if (options.createDirs) await fsp.mkdir(path.dirname(abs), { recursive: true });
    const nofollow = (constants as { O_NOFOLLOW?: number }).O_NOFOLLOW ?? 0;
    try {
      await fsp.writeFile(abs, data, { flag: constants.O_WRONLY | constants.O_CREAT | constants.O_TRUNC | nofollow });
    } catch (error) {
      const errno = errnoOf(error);
      if (errno === 'ELOOP') throw new ToolFailure('outside_root', 'the file became a symlink');
      if (errno === 'EISDIR') throw new ToolFailure('is_a_directory', 'is a directory');
      if (MISSING.has(errno ?? '')) throw new ToolFailure('not_found', 'the parent directory does not exist');
      throw error;
    }
  }

  async readDir(rel: string): Promise<FsDirent[]> {
    const abs = await this.#path(rel, true);
    const entries = await fsp.readdir(abs, { withFileTypes: true });
    return entries.map((entry) => ({ name: entry.name, kind: kindOf(entry) }));
  }

  async mkdir(rel: string): Promise<void> {
    await fsp.mkdir(await this.#path(rel, true), { recursive: true });
  }

  async rename(from: string, to: string): Promise<void> {
    await fsp.rename(await this.#path(from, false), await this.#path(to, false));
  }

  async remove(rel: string, options: { readonly recursive: boolean }): Promise<void> {
    const abs = await this.#path(rel, false);
    const stat = await fsp.lstat(abs);
    if (stat.isDirectory()) await fsp.rm(abs, { recursive: options.recursive, force: false });
    else await fsp.unlink(abs);
  }

  async linkInside(rel: string): Promise<boolean> {
    try {
      await this.#path(rel, true);
      return true;
    } catch {
      return false;
    }
  }

  /** Absolute path of a confined directory (for spawning processes in it). */
  async directory(rel: string): Promise<string> {
    return this.#path(rel, true);
  }

  /** A path a runner printed → root-relative (undefined when outside). */
  relativize(printed: string, cwd = '.'): string | undefined {
    const cleaned = printed.replace(/^file:\/\//, '');
    const abs = path.isAbsolute(cleaned) ? cleaned : path.join(this.root, cwd, cleaned);
    const relative = path.relative(this.root, path.normalize(abs));
    if (relative === '' || relative.startsWith('..') || path.isAbsolute(relative)) return undefined;
    return relative.split(path.sep).join('/');
  }
}
