/**
 * The file endpoints (A1.13): the lazily listed tree with git decorations, a file with its etag, a write against
 * that etag, text search and "go to file". Every one is a tool call on the project's host (./workspace.ts), so the
 * confinement, `.git/` and the protected globs are the tool host's, proven by its conformance suite. A write first
 * checks the project's storage limit for the bytes it adds (server/features/storage/limits.ts › assertFits).
 */
import { lstat, readdir, realpath } from 'node:fs/promises';
import { join, sep } from 'node:path';
import type {
  CodeFile,
  CodeFileList,
  CodeFileWritten,
  CodeSearchQuery,
  CodeSearchResult,
  CodeTreeListing,
  GitFileState,
} from '../../../src/api/contract/index.ts';
import type { ToolHost } from '../../../packages/tool-host/src/host/types.ts';
import { HttpError } from '../../core/errors.ts';
import type { AppServices } from '../../core/module.ts';
import { assertFits } from '../storage/limits.ts';
import { projectsRoot } from '../storage/module.ts';
import { callTool, runTool } from './tools.ts';
import type { OpenProject } from './workspace.ts';

/** Language ids by extension (what `CodeFile.language` reports; the editor's highlighting). */
const LANGUAGES: Readonly<Record<string, string>> = {
  ts: 'typescript',
  tsx: 'typescript',
  mts: 'typescript',
  cts: 'typescript',
  js: 'javascript',
  jsx: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
  json: 'json',
  md: 'markdown',
  css: 'css',
  html: 'html',
  rs: 'rust',
  py: 'python',
  sh: 'shell',
  yml: 'yaml',
  yaml: 'yaml',
  toml: 'toml',
  sql: 'sql',
  go: 'go',
};

export function languageOf(path: string): string | null {
  const name = path.slice(path.lastIndexOf('/') + 1);
  const dot = name.lastIndexOf('.');
  return dot <= 0 ? null : (LANGUAGES[name.slice(dot + 1).toLowerCase()] ?? null);
}

/** Working-tree states by path, folders taking `modified` from what changed inside (empty: not a repository). */
async function gitStates(host: ToolHost, project: OpenProject): Promise<ReadonlyMap<string, GitFileState>> {
  const states = new Map<string, GitFileState>();
  // No repository, no git call (each one is an exec in the sandbox).
  if (!(await isRepository(project))) return states;
  const status = await callTool(host, 'git.status', {});
  if (!status.ok) return states;
  for (const file of status.output.files) {
    const state: GitFileState = file.index !== 'unmodified' ? file.index : file.worktree;
    states.set(file.path, state);
    let slash = file.path.lastIndexOf('/');
    while (slash > 0) {
      const dir = file.path.slice(0, slash);
      if (!states.has(dir)) states.set(dir, 'modified');
      slash = dir.lastIndexOf('/');
    }
  }
  return states;
}

/** Whether the project's root holds a repository (a look at the hub's folder, never a git call). */
export async function isRepository(project: OpenProject): Promise<boolean> {
  const info = await lstat(join(project.dir, '.git')).catch(() => null);
  return info !== null && (info.isDirectory() || info.isFile());
}

export async function listTree(
  host: ToolHost,
  project: OpenProject,
  path: string | undefined,
  skip?: number,
): Promise<CodeTreeListing> {
  if (skip !== undefined && skip > 0) return listTreePage(host, project, path, skip);
  const listing = await runTool(host, 'fs.list', path === undefined ? {} : { path });
  const states = await gitStates(host, project);
  return {
    path: listing.path,
    entries: listing.entries.flatMap((entry) =>
      entry.kind === 'other'
        ? []
        : [
            {
              name: entry.name,
              path: entry.path,
              kind: entry.kind,
              size: entry.size,
              git: states.get(entry.path) ?? null,
              outsideRoot: entry.outsideRoot ?? false,
            },
          ],
    ),
    truncated: listing.truncated,
    // The listing's own count (entries of any kind), so the next page starts exactly where this one ended.
    ...(listing.truncated ? { next: listing.entries.length } : {}),
  };
}

/** How many entries one page of a folder read past the host's limit holds (the host's own `maxListEntries`). */
const PAGE_ENTRIES = 5_000;

/**
 * The entries of a folder from `skip` on: what `fs.list` cut off at its limit (`truncated`). The host lists at most
 * `maxListEntries` and has no cursor, so a later page is read here, straight from the project's folder, in the host's
 * own order (directories first, then by name; `.git` never) so a page picks up exactly where the host's stopped. The
 * folder must resolve inside the project (a symlink out of it is refused), and an entry that is a link is listed,
 * never followed, with `outsideRoot` as the host reports it.
 */
async function listTreePage(
  host: ToolHost,
  project: OpenProject,
  path: string | undefined,
  skip: number,
): Promise<CodeTreeListing> {
  const rel = (path ?? '.').replace(/\\/g, '/').replace(/^\/+/, '');
  const parts = rel.split('/').filter((part) => part !== '' && part !== '.');
  if (parts.includes('..')) throw new HttpError('validation', 'The folder must be inside the project.');
  const root = await realpath(project.dir);
  const dir = await realpath(join(root, ...parts)).catch(() => {
    throw new HttpError('not_found', 'The folder was not found.');
  });
  if (dir !== root && !dir.startsWith(`${root}${sep}`))
    throw new HttpError('validation', 'The folder is outside the project.');
  const found = (await readdir(dir, { withFileTypes: true }))
    .filter((entry) => entry.name !== '.git')
    .map((entry) => ({
      name: entry.name,
      kind: entry.isDirectory()
        ? ('dir' as const)
        : entry.isFile()
          ? ('file' as const)
          : entry.isSymbolicLink()
            ? ('symlink' as const)
            : ('other' as const),
    }))
    .sort((a, b) => {
      if ((a.kind === 'dir') !== (b.kind === 'dir')) return a.kind === 'dir' ? -1 : 1;
      return a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
    });
  const page = found.slice(skip, skip + PAGE_ENTRIES);
  const states = await gitStates(host, project);
  const base = parts.join('/');
  const entries = await Promise.all(
    page.map(async (entry) => {
      const entryPath = base === '' ? entry.name : `${base}/${entry.name}`;
      const stat = await lstat(join(dir, entry.name)).catch(() => null);
      const outsideRoot =
        entry.kind === 'symlink'
          ? await realpath(join(dir, entry.name)).then(
              (target) => target !== root && !target.startsWith(`${root}${sep}`),
              () => true,
            )
          : false;
      return { entry, entryPath, size: entry.kind === 'file' ? (stat?.size ?? 0) : 0, outsideRoot };
    }),
  );
  const more = skip + page.length < found.length;
  return {
    path: base === '' ? '.' : base,
    entries: entries.flatMap(({ entry, entryPath, size, outsideRoot }) =>
      entry.kind === 'other'
        ? []
        : [
            {
              name: entry.name,
              path: entryPath,
              kind: entry.kind,
              size,
              git: states.get(entryPath) ?? null,
              outsideRoot,
            },
          ],
    ),
    truncated: more,
    ...(more ? { next: skip + page.length } : {}),
  };
}

export async function readFile(
  host: ToolHost,
  path: string,
  startLine: number | undefined,
  endLine: number | undefined,
): Promise<CodeFile> {
  const range =
    startLine === undefined && endLine === undefined
      ? {}
      : {
          offset: startLine ?? 1,
          ...(endLine === undefined ? {} : { limit: Math.max(1, endLine - (startLine ?? 1) + 1) }),
        };
  const read = await callTool(host, 'fs.read', { path, ...range });
  if (!read.ok && read.error.code === 'binary_file') {
    const stat = await runTool(host, 'fs.stat', { path });
    return {
      path: stat.path,
      content: '',
      etag: stat.etag ?? '',
      size: stat.size,
      binary: true,
      encoding: null,
      lineEnding: null,
      totalLines: 0,
      startLine: 0,
      endLine: 0,
      truncated: false,
      language: null,
    };
  }
  const output = read.ok ? read.output : await runTool(host, 'fs.read', { path, ...range });
  return {
    path: output.path,
    content: output.content,
    etag: output.etag,
    size: output.size,
    binary: output.binary,
    encoding: output.encoding,
    lineEnding: output.lineEnding,
    totalLines: output.totalLines,
    startLine: output.startLine,
    endLine: output.endLine,
    truncated: output.truncated,
    language: languageOf(output.path),
  };
}

export async function writeFile(
  services: AppServices,
  host: ToolHost,
  project: OpenProject,
  body: { readonly path: string; readonly content: string; readonly baseEtag: string | null },
): Promise<CodeFileWritten> {
  // Called OUTSIDE any request transaction (the route is on the system handle, ./module.ts): with a limit set the
  // check walks the projects root, and on SQLite a transaction held through it would hold the one connection
  // (2026-11-25). The limit row is read on the system handle.
  const before = await callTool(host, 'fs.stat', { path: body.path });
  const oldSize = before.ok ? before.output.size : 0;
  const newSize = Buffer.byteLength(body.content, 'utf8');
  // System handle: the limits are the server's rows (server admins set them), not the tenant's; the subject is the
  // project's own organisation or person.
  await assertFits(
    services.db,
    services.config,
    await projectsRoot(services),
    project.place,
    Math.max(0, newSize - oldSize),
  );
  return runTool(host, 'fs.write', { path: body.path, content: body.content, baseEtag: body.baseEtag });
}

export async function searchCode(host: ToolHost, query: CodeSearchQuery): Promise<CodeSearchResult> {
  const found = await runTool(host, 'fs.grep', {
    pattern: query.q,
    literal: query.regex !== true,
    ignoreCase: query.caseSensitive !== true,
    ...(query.include === undefined ? {} : { glob: query.include }),
    limit: Math.min(Math.max(1, query.limit ?? 200), 500),
  });
  return {
    matches: found.matches.map((match) => ({
      path: match.path,
      line: match.line,
      column: match.column,
      text: match.text,
    })),
    filesSearched: found.filesSearched,
    truncated: found.truncated,
  };
}

/** "Go to file": every file (`fs.glob`, .gitignore respected), filtered by the characters of `q` in order. */
export async function listFiles(
  host: ToolHost,
  q: string | undefined,
  limit: number | undefined,
): Promise<CodeFileList> {
  const found = await runTool(host, 'fs.glob', { pattern: '**/*' });
  const wanted = (q ?? '').toLowerCase();
  const matches = found.paths.filter((path) => {
    let at = 0;
    for (const char of path.toLowerCase()) if (char === wanted[at]) at += 1;
    return at === wanted.length;
  });
  const cap = Math.min(Math.max(1, limit ?? 200), 1000);
  return { paths: matches.slice(0, cap), truncated: found.truncated || matches.length > cap };
}
