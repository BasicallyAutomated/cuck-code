/**
 * A generator's change set, planned in memory and written in one go: nothing touches the disk until every edit
 * has been computed (an anchor that is missing or a file that already exists aborts the whole run with no change).
 * On commit, every created or edited source file goes through Prettier with the repo's config, so generated code
 * passes `format:check` as written; then the run prints exactly which files it created, edited and deleted.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import * as prettier from 'prettier';
import { REPO_ROOT, toPosix } from '../../lib/paths.ts';
import { out as printLine } from './io.ts';
import { GenError } from './names.ts';

const FORMATTED = /\.(?:ts|tsx|css|md|json)$/;

type Entry = { readonly kind: 'create' | 'edit'; content: string } | { readonly kind: 'delete' };

export class Plan {
  readonly root: string;
  readonly #entries = new Map<string, Entry>();
  readonly #notes: string[] = [];

  constructor(root: string = REPO_ROOT) {
    this.root = root;
  }

  #abs(rel: string): string {
    return path.join(this.root, rel);
  }

  /** Whether `rel` exists after the planned changes. */
  exists(rel: string): boolean {
    const entry = this.#entries.get(rel);
    if (entry !== undefined) return entry.kind !== 'delete';
    for (const [planned, value] of this.#entries) {
      if (value.kind === 'delete' && rel.startsWith(`${planned}/`)) return false;
    }
    return existsSync(this.#abs(rel));
  }

  /** The file's content after the planned changes. */
  read(rel: string): string {
    const entry = this.#entries.get(rel);
    if (entry?.kind === 'delete' || (entry === undefined && !existsSync(this.#abs(rel)))) {
      throw new GenError(`${rel} does not exist`);
    }
    return entry === undefined ? readFileSync(this.#abs(rel), 'utf8') : entry.content;
  }

  /** Plans a new file; refuses to overwrite anything. */
  create(rel: string, content: string): void {
    if (this.exists(rel)) throw new GenError(`${rel} already exists: refusing to overwrite it`);
    this.#entries.set(rel, { kind: 'create', content });
  }

  /** Plans an edit of an existing (or planned) file. */
  edit(rel: string, change: (text: string) => string): void {
    const before = this.read(rel);
    const after = change(before);
    if (after === before) return;
    const entry = this.#entries.get(rel);
    this.#entries.set(rel, { kind: entry?.kind === 'create' ? 'create' : 'edit', content: after });
  }

  /** Plans the deletion of a file or a whole directory (no-op when it does not exist). */
  remove(rel: string): void {
    if (!this.exists(rel)) return;
    if (this.#entries.get(rel)?.kind === 'create') {
      this.#entries.delete(rel);
      return;
    }
    this.#entries.set(rel, { kind: 'delete' });
  }

  /** A line printed after the summary (follow-up the generator cannot do itself). */
  note(text: string): void {
    this.#notes.push(text);
  }

  get empty(): boolean {
    return this.#entries.size === 0;
  }

  /** Repo-relative files under `dirs` after the planned changes (deleted ones excluded, created ones included). */
  files(dirs: readonly string[], test: (rel: string) => boolean): string[] {
    const found = new Set(dirs.flatMap((dir) => listFiles(this.root, dir, test)));
    for (const [rel, entry] of this.#entries) {
      if (entry.kind !== 'delete' && test(rel) && dirs.some((dir) => rel.startsWith(`${dir}/`))) found.add(rel);
    }
    return [...found].filter((rel) => this.exists(rel)).sort();
  }

  /** Whether `rel` (a file) is deleted by this plan, directly or with its directory. */
  deletes(rel: string): boolean {
    for (const [planned, entry] of this.#entries) {
      if (entry.kind === 'delete' && (rel === planned || rel.startsWith(`${planned}/`))) return true;
    }
    return false;
  }

  /** Formats, writes and deletes; prints the summary. Returns the touched paths. */
  async commit(log: (line: string) => void = printLine): Promise<string[]> {
    const formatted = new Map<string, string>();
    for (const [rel, entry] of this.#entries) {
      if (entry.kind === 'delete') continue;
      formatted.set(rel, await format(this.#abs(rel), rel, entry.content));
    }
    const sorted = [...this.#entries].sort(([a], [b]) => a.localeCompare(b));
    const directories = new Set(sorted.filter(([rel]) => isDirectory(this.#abs(rel))).map(([rel]) => rel));
    for (const [rel, entry] of sorted) {
      const abs = this.#abs(rel);
      if (entry.kind === 'delete') {
        rmSync(abs, { recursive: true, force: true });
      } else {
        mkdirSync(path.dirname(abs), { recursive: true });
        writeFileSync(abs, formatted.get(rel) ?? entry.content);
      }
    }
    const group = (kind: Entry['kind'], title: string): void => {
      const files = sorted.filter(([, entry]) => entry.kind === kind).map(([rel]) => rel);
      if (files.length === 0) return;
      log(`${title} (${String(files.length)}):`);
      for (const file of files) log(`  ${file}${directories.has(file) ? '/' : ''}`);
    };
    group('create', 'Created');
    group('edit', 'Edited');
    group('delete', 'Deleted');
    if (this.#notes.length > 0) {
      log('');
      for (const note of this.#notes) log(note);
    }
    return sorted.map(([rel]) => rel);
  }
}

function isDirectory(abs: string): boolean {
  try {
    return statSync(abs).isDirectory();
  } catch {
    return false;
  }
}

async function format(abs: string, rel: string, content: string): Promise<string> {
  if (!FORMATTED.test(rel)) return content;
  const config = (await prettier.resolveConfig(abs, { editorconfig: true })) ?? {};
  try {
    return await prettier.format(content, { ...config, filepath: abs });
  } catch (error) {
    throw new GenError(`${rel}: the generated text does not parse (${String(error)})`);
  }
}

/** Repo-relative POSIX paths of `dir`'s files matching `test` (recursive). */
export function listFiles(root: string, dir: string, test: (rel: string) => boolean): string[] {
  const abs = path.join(root, dir);
  if (!existsSync(abs)) return [];
  const out: string[] = [];
  const walk = (current: string): void => {
    for (const name of readdirSafe(current)) {
      if (name === 'node_modules') continue; // A workspace's own dependencies (server/, packages/*) are no source.
      const full = path.join(current, name);
      if (isDirectory(full)) walk(full);
      else {
        const rel = toPosix(path.relative(root, full));
        if (test(rel)) out.push(rel);
      }
    }
  };
  walk(abs);
  return out.sort();
}

function readdirSafe(abs: string): string[] {
  try {
    return readdirSync(abs).sort();
  } catch {
    return [];
  }
}
