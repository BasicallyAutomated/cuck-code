/**
 * An in-memory file system with directories, files and symlinks, under a virtual root (default `/workspace`;
 * anything else in the namespace — `/outside/…` — is outside it). Symlinks resolve like the kernel's: relative to
 * their directory, absolute from `/`, at most 40 hops; a resolution that ends outside the root is refused with
 * `outside_root`, exactly as the Node host refuses a realpath outside it.
 */
import { ToolFailure } from '../protocol/errors.ts';
import type { FsDirent, FsStat, HostFileSystem } from '../host/types.ts';

type Node =
  | { readonly kind: 'file'; readonly data: Uint8Array; readonly mtimeMs: number }
  | { readonly kind: 'dir'; readonly mtimeMs: number }
  | { readonly kind: 'symlink'; readonly target: string; readonly mtimeMs: number };

/** What a fixture can hold per path: text, bytes, `{ symlink }` or `{ dir: true }`. */
export type MemoryEntry = string | Uint8Array | { readonly symlink: string } | { readonly dir: true };

export interface MemoryFsOptions {
  /** Absolute virtual path of the project root. Default `/workspace`. */
  readonly root?: string;
  /** Entries outside the root, by absolute virtual path (to test escapes). */
  readonly outside?: Readonly<Record<string, MemoryEntry>>;
  readonly now?: () => number;
}

const MAX_HOPS = 40;

function segments(path: string): string[] {
  return path.split('/').filter((segment) => segment !== '' && segment !== '.');
}

function dirname(abs: string): string {
  const slash = abs.lastIndexOf('/');
  return slash <= 0 ? '/' : abs.slice(0, slash);
}

function join(dir: string, name: string): string {
  return dir === '/' ? `/${name}` : `${dir}/${name}`;
}

export class MemoryFs implements HostFileSystem {
  readonly root: string;
  readonly #nodes = new Map<string, Node>();
  readonly #now: () => number;

  constructor(entries: Readonly<Record<string, MemoryEntry>> = {}, options: MemoryFsOptions = {}) {
    this.root = `/${segments(options.root ?? '/workspace').join('/')}`;
    this.#now = options.now ?? (() => 0);
    this.#mkdirs('/');
    this.#mkdirs(this.root);
    for (const [path, entry] of Object.entries(options.outside ?? {}))
      this.#seed(`/${segments(path).join('/')}`, entry);
    for (const [path, entry] of Object.entries(entries)) this.#seed(join(this.root, segments(path).join('/')), entry);
  }

  #seed(abs: string, entry: MemoryEntry): void {
    this.#mkdirs(dirname(abs));
    const mtimeMs = this.#now();
    if (typeof entry === 'string')
      this.#nodes.set(abs, { kind: 'file', data: new TextEncoder().encode(entry), mtimeMs });
    else if (entry instanceof Uint8Array) this.#nodes.set(abs, { kind: 'file', data: entry, mtimeMs });
    else if ('symlink' in entry) this.#nodes.set(abs, { kind: 'symlink', target: entry.symlink, mtimeMs });
    else this.#mkdirs(abs);
  }

  #mkdirs(abs: string): void {
    let current = '';
    for (const segment of segments(abs)) {
      current = `${current}/${segment}`;
      const node = this.#nodes.get(current);
      if (!node) this.#nodes.set(current, { kind: 'dir', mtimeMs: this.#now() });
    }
    if (!this.#nodes.has('/')) this.#nodes.set('/', { kind: 'dir', mtimeMs: this.#now() });
  }

  #inside(abs: string): boolean {
    return abs === this.root || abs.startsWith(`${this.root}/`);
  }

  /** Resolves `abs`; follows the final symlink when `followFinal`. Throws `outside_root` on a loop. */
  #resolve(abs: string, followFinal: boolean): string {
    const pending = segments(abs);
    let current = '/';
    let hops = 0;
    while (pending.length > 0) {
      const segment = pending.shift() ?? '';
      if (segment === '..') {
        current = dirname(current);
        continue;
      }
      const next = join(current, segment);
      const node = this.#nodes.get(next);
      if (node?.kind === 'symlink' && (pending.length > 0 || followFinal)) {
        hops += 1;
        if (hops > MAX_HOPS) throw new ToolFailure('outside_root', 'too many symlink hops');
        if (node.target.startsWith('/')) current = '/';
        pending.unshift(...segments(node.target));
        continue;
      }
      if (node && node.kind !== 'dir' && pending.length > 0)
        throw new ToolFailure('not_a_directory', 'not a directory');
      current = next;
    }
    return current;
  }

  /** The confined absolute path of `rel`, following the final link or not. */
  #path(rel: string, followFinal: boolean): string {
    const lexical = rel === '.' ? this.root : join(this.root, rel);
    if (followFinal) {
      const abs = this.#resolve(lexical, true);
      if (!this.#inside(abs)) throw new ToolFailure('outside_root', 'the path resolves outside the project root');
      return abs;
    }
    if (rel === '.') return this.root;
    const parent = this.#resolve(dirname(lexical), true);
    if (!this.#inside(parent)) throw new ToolFailure('outside_root', 'the path resolves outside the project root');
    return join(parent, lexical.slice(lexical.lastIndexOf('/') + 1));
  }

  #stat(node: Node | undefined): FsStat | null {
    if (!node) return null;
    return { kind: node.kind, size: node.kind === 'file' ? node.data.length : 0, mtimeMs: node.mtimeMs };
  }

  lstat(rel: string): Promise<FsStat | null> {
    return Promise.resolve(this.#stat(this.#nodes.get(this.#path(rel, false))));
  }

  stat(rel: string): Promise<FsStat | null> {
    try {
      return Promise.resolve(this.#stat(this.#nodes.get(this.#path(rel, true))));
    } catch (error) {
      if (error instanceof ToolFailure && error.error.code === 'not_a_directory') return Promise.resolve(null);
      throw error;
    }
  }

  readFile(rel: string): Promise<Uint8Array> {
    const node = this.#nodes.get(this.#path(rel, true));
    if (!node) throw new ToolFailure('not_found', 'no such file');
    if (node.kind !== 'file') throw new ToolFailure('is_a_directory', 'is a directory');
    return Promise.resolve(node.data.slice());
  }

  async readRange(rel: string, offset: number, length: number): Promise<Uint8Array> {
    return (await this.readFile(rel)).subarray(offset, offset + length);
  }

  writeFile(rel: string, data: Uint8Array, options: { readonly createDirs: boolean }): Promise<void> {
    const abs = this.#path(rel, true);
    const parent = this.#nodes.get(dirname(abs));
    if (!parent) {
      if (!options.createDirs) throw new ToolFailure('not_found', 'the parent directory does not exist');
      this.#mkdirs(dirname(abs));
    } else if (parent.kind !== 'dir') throw new ToolFailure('not_a_directory', 'the parent is not a directory');
    if (this.#nodes.get(abs)?.kind === 'dir') throw new ToolFailure('is_a_directory', 'is a directory');
    this.#nodes.set(abs, { kind: 'file', data: data.slice(), mtimeMs: this.#now() });
    return Promise.resolve();
  }

  readDir(rel: string): Promise<FsDirent[]> {
    const abs = this.#path(rel, true);
    const node = this.#nodes.get(abs);
    if (!node) throw new ToolFailure('not_found', 'no such directory');
    if (node.kind !== 'dir') throw new ToolFailure('not_a_directory', 'not a directory');
    const prefix = abs === '/' ? '/' : `${abs}/`;
    const out: FsDirent[] = [];
    for (const [path, child] of this.#nodes) {
      if (path.startsWith(prefix) && path !== abs && !path.slice(prefix.length).includes('/')) {
        out.push({ name: path.slice(prefix.length), kind: child.kind });
      }
    }
    return Promise.resolve(out);
  }

  mkdir(rel: string): Promise<void> {
    const abs = this.#path(rel, true);
    const node = this.#nodes.get(abs);
    if (node && node.kind !== 'dir') throw new ToolFailure('already_exists', 'a file is in the way');
    this.#mkdirs(abs);
    return Promise.resolve();
  }

  rename(from: string, to: string): Promise<void> {
    const source = this.#path(from, false);
    const target = this.#path(to, false);
    if (!this.#nodes.has(source)) throw new ToolFailure('not_found', 'no such file or directory');
    if (!this.#nodes.has(dirname(target))) this.#mkdirs(dirname(target));
    if (this.#nodes.get(target)?.kind === 'dir') this.#removeTree(target);
    for (const [path, node] of [...this.#nodes]) {
      if (path === source || path.startsWith(`${source}/`)) {
        this.#nodes.delete(path);
        this.#nodes.set(target + path.slice(source.length), node);
      }
    }
    return Promise.resolve();
  }

  #removeTree(abs: string): void {
    for (const path of [...this.#nodes.keys()]) {
      if (path === abs || path.startsWith(`${abs}/`)) this.#nodes.delete(path);
    }
  }

  remove(rel: string, options: { readonly recursive: boolean }): Promise<void> {
    const abs = this.#path(rel, false);
    const node = this.#nodes.get(abs);
    if (!node) throw new ToolFailure('not_found', 'no such file or directory');
    if (node.kind === 'dir' && !options.recursive) {
      const prefix = `${abs}/`;
      if ([...this.#nodes.keys()].some((path) => path.startsWith(prefix))) {
        throw new ToolFailure('io_error', 'the directory is not empty', { errno: 'ENOTEMPTY' });
      }
    }
    this.#removeTree(abs);
    return Promise.resolve();
  }

  linkInside(rel: string): Promise<boolean> {
    try {
      this.#path(rel, true);
      return Promise.resolve(true);
    } catch {
      return Promise.resolve(false);
    }
  }

  // ── for the mock backend and tests (not part of HostFileSystem) ───────────────────────────────────

  /** Every file under the root (`.git` excluded), by relative path. */
  files(): Map<string, Uint8Array> {
    const out = new Map<string, Uint8Array>();
    const prefix = `${this.root}/`;
    for (const [path, node] of this.#nodes) {
      if (node.kind !== 'file' || !path.startsWith(prefix)) continue;
      const rel = path.slice(prefix.length);
      if (rel === '.git' || rel.startsWith('.git/')) continue;
      out.set(rel, node.data);
    }
    return out;
  }

  /** A file's text (UTF-8), or null when it is not a file. */
  text(rel: string): string | null {
    const node = this.#nodes.get(join(this.root, segments(rel).join('/')));
    return node?.kind === 'file' ? new TextDecoder().decode(node.data) : null;
  }

  /** A file anywhere in the virtual namespace, by absolute path (tests prove nothing escaped the root). */
  textAt(abs: string): string | null {
    const node = this.#nodes.get(`/${segments(abs).join('/')}`);
    return node?.kind === 'file' ? new TextDecoder().decode(node.data) : null;
  }

  /** Replaces the whole tree under the root (a branch switch, a checkout). `.git` is kept. */
  replaceFiles(files: ReadonlyMap<string, Uint8Array>): void {
    const prefix = `${this.root}/`;
    for (const path of [...this.#nodes.keys()]) {
      const rel = path.slice(prefix.length);
      if (path.startsWith(prefix) && rel !== '.git' && !rel.startsWith('.git/')) this.#nodes.delete(path);
    }
    for (const [rel, data] of files) this.#seed(join(this.root, rel), data);
  }
}
