/**
 * The project's own files as the harness keeps its records in them (plans in `<data folder>/plans/`, accepted invariants and
 * tripwires in `<data folder>/knowledge/`): versioned with the project, readable by every surface and by a person. One small
 * interface, so the local profile (`node:fs`), the server (the project's tool host) and a test (a map) share the stores.
 */
import type { ToolHostPort } from '../ports.ts';

export interface ProjectFiles {
  /** The file's text, or null when it does not exist (or cannot be read as text). */
  read(path: string, signal: AbortSignal): Promise<string | null>;
  write(path: string, content: string, signal: AbortSignal): Promise<void>;
  /** Root-relative paths matching a glob (`<data folder>/plans/*.md`), hidden folders included, .gitignore not applied. */
  list(pattern: string, signal: AbortSignal): Promise<readonly string[]>;
  /** A version tag that changes whenever the file does (an etag), or null when it does not exist. */
  tag(path: string, signal: AbortSignal): Promise<string | null>;
}

/** The project's files through its tool host (the sandbox's view of the project). */
export function toolHostFiles(host: ToolHostPort): ProjectFiles {
  return {
    async read(path, signal) {
      const result = await host.call({ tool: 'fs.read', input: { path } }, { signal });
      return result.ok && !result.output.binary ? result.output.content : null;
    },
    async write(path, content, signal) {
      const result = await host.call({ tool: 'fs.write', input: { path, content, createDirs: true } }, { signal });
      if (!result.ok) throw new Error(`could not write ${path}: ${result.error.message}`);
    },
    async list(pattern, signal) {
      const result = await host.call(
        { tool: 'fs.glob', input: { pattern, includeHidden: true, respectGitignore: false } },
        { signal },
      );
      return result.ok ? result.output.paths : [];
    },
    async tag(path, signal) {
      const result = await host.call({ tool: 'fs.stat', input: { path } }, { signal });
      return result.ok ? result.output.etag : null;
    },
  };
}

/** Files in a map (tests, the gallery, a host with no project yet). */
export function memoryFiles(initial: Readonly<Record<string, string>> = {}): ProjectFiles & {
  readonly files: Map<string, string>;
} {
  const files = new Map(Object.entries(initial));
  const versions = new Map<string, number>();
  const toRegExp = (pattern: string): RegExp =>
    new RegExp(
      `^${pattern
        .replace(/[.+^${}()|[\]\\]/g, '\\$&')
        .replace(/\*\*\//g, '(?:.*/)?')
        .replace(/\*\*/g, '.*')
        .replace(/\*/g, '[^/]*')}$`,
    );
  return {
    files,
    read: (path) => Promise.resolve(files.get(path) ?? null),
    write(path, content) {
      files.set(path, content);
      versions.set(path, (versions.get(path) ?? 0) + 1);
      return Promise.resolve();
    },
    list(pattern) {
      const regex = toRegExp(pattern);
      return Promise.resolve([...files.keys()].filter((path) => regex.test(path)).sort());
    },
    tag: (path) => Promise.resolve(files.has(path) ? `v${String(versions.get(path) ?? 0)}` : null),
  };
}
