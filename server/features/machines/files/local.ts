/**
 * One side of a `copy_files` on THIS machine's disk (packages/agent-runtime/src/tools/machines/copy.ts › FileHost): the
 * session's project folder. Every path is relative to the root and must stay inside it (`..`, an absolute path and a
 * symlink out are refused), the way the tool host confines its own.
 */
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import {
  appendFile,
  chmod,
  lstat,
  mkdir,
  open,
  readdir,
  realpath,
  rename,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import type { FileEntry, FileHost, Listing } from '../../../../packages/agent-runtime/src/tools/machines/copy.ts';

/** One chunk: 1 MiB (a local read costs nothing; the other side's chunk decides). */
const LOCAL_CHUNK = 1024 * 1024;

/** `*` and `?` in an exclude name, as `find -name` reads them. */
export function nameMatcher(patterns: readonly string[]): (name: string) => boolean {
  const regexes = patterns.map(
    (pattern) =>
      new RegExp(
        `^${pattern
          .split('')
          .map((char) => (char === '*' ? '.*' : char === '?' ? '.' : char.replace(/[.+^${}()|[\]\\]/g, '\\$&')))
          .join('')}$`,
      ),
  );
  return (name) => regexes.some((regex) => regex.test(name));
}

export function localFileHost(root: string, label = 'the project'): FileHost {
  const base = resolve(root);
  const inside = async (path: string): Promise<string> => {
    if (isAbsolute(path)) throw new Error(`${path}: a path relative to ${label}`);
    const full = resolve(base, path);
    const rel = relative(base, full);
    if (rel.startsWith('..') || isAbsolute(rel)) throw new Error(`${path} is outside ${label}`);
    // The nearest existing parent must resolve inside the root (a symlink out is refused).
    let probe = full;
    for (;;) {
      try {
        const real = await realpath(probe);
        const realBase = await realpath(base);
        if (real !== realBase && !real.startsWith(realBase + sep)) throw new Error(`${path} is outside ${label}`);
        break;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
        const up = dirname(probe);
        if (up === probe) break;
        probe = up;
      }
    }
    return full;
  };
  const sizeOf = async (path: string): Promise<number | null> => {
    try {
      const info = await stat(await inside(path));
      return info.isFile() ? info.size : null;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw error;
    }
  };
  return {
    label,
    chunkBytes: LOCAL_CHUNK,
    async list(path, excludes): Promise<Listing | null> {
      const full = await inside(path);
      let info;
      try {
        info = await lstat(full);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
        throw error;
      }
      const executable = (mode: number): boolean => (mode & 0o111) !== 0;
      if (info.isFile())
        return { kind: 'file', files: [{ path: '', size: info.size, executable: executable(info.mode) }] };
      if (!info.isDirectory()) return null;
      const excluded = nameMatcher(excludes);
      const files: FileEntry[] = [];
      const walk = async (dir: string, prefix: string): Promise<void> => {
        for (const entry of await readdir(dir, { withFileTypes: true })) {
          if (excluded(entry.name)) continue;
          const rel = prefix === '' ? entry.name : `${prefix}/${entry.name}`;
          if (entry.isDirectory()) await walk(join(dir, entry.name), rel);
          else if (entry.isFile()) {
            const one = await stat(join(dir, entry.name));
            files.push({ path: rel, size: one.size, executable: executable(one.mode) });
          }
          // Symlinks and sockets are left out (as `find -type f` leaves them).
        }
      };
      await walk(full, '');
      files.sort((a, b) => a.path.localeCompare(b.path));
      return { kind: 'dir', files };
    },
    size: (path) => sizeOf(path),
    async sha256(path, _signal, bytes) {
      const full = await inside(path);
      if ((await sizeOf(path)) === null) return null;
      if (bytes === 0) return createHash('sha256').digest('hex');
      const hash = createHash('sha256');
      await new Promise<void>((done, fail) => {
        createReadStream(full, bytes === undefined ? {} : { start: 0, end: bytes - 1 })
          .on('data', (data) => hash.update(data))
          .on('end', done)
          .on('error', fail);
      });
      return hash.digest('hex');
    },
    async read(path, offset, length) {
      const handle = await open(await inside(path), 'r');
      try {
        const buffer = Buffer.alloc(length);
        let got = 0;
        while (got < length) {
          const { bytesRead } = await handle.read(buffer, got, length - got, offset + got);
          if (bytesRead === 0) break;
          got += bytesRead;
        }
        return buffer.subarray(0, got);
      } finally {
        await handle.close();
      }
    },
    async append(path, bytes) {
      const full = await inside(path);
      await mkdir(dirname(full), { recursive: true });
      await appendFile(full, bytes);
    },
    async truncate(path) {
      const full = await inside(path);
      await mkdir(dirname(full), { recursive: true });
      await writeFile(full, new Uint8Array(0));
    },
    async commit(from, to, executable) {
      const target = await inside(to);
      await mkdir(dirname(target), { recursive: true });
      await rename(await inside(from), target);
      if (executable) await chmod(target, 0o755);
    },
    async remove(path) {
      await rm(await inside(path), { force: true });
    },
    close: () => Promise.resolve(),
  };
}
