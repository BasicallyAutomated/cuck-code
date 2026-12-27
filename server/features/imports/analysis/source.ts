/**
 * What the analysis may read (A2d.6): the project's files after the secret scan, through one door. `/init`'s own
 * rules apply (`scanned`: secret-looking paths and the project's blocks are never listed or read), and every text
 * passes the secret shapes once more on the way out, so a value the scan could not move (a shape it does not know
 * where to put) is still a marker by the time a model sees it. `.git` and the harness's own data folder are not read.
 *
 * The subagents reach it through two read-only tools, `list_project_files` and `read_project_file`.
 */
import { lstat, readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import * as z from 'zod';
import { scanned, type RepoFileEntry, type RepoSource } from '@cuckcode/agent-runtime';
import { defineTool, defineToolSet, type ToolSet } from '@cuckcode/agent-runtime/tools';
import { SECRET_RULES } from '../../../../packages/tool-host/src/policy/secrets.ts';
import { safeRelative } from '../paths.ts';
import { SCAN_MAX_BYTES } from '../secrets.ts';

/** Folders never listed or read: the repository's data, dependencies and the host's own project data folder. */
const skipOf = (dataFolder: string): ReadonlySet<string> => new Set(['.git', dataFolder, 'node_modules']);
/** At most this many files are listed by one `list_project_files` call; past it the answer says `truncated`. */
export const LIST_CAP = 2000;
/**
 * At most this many files go to `/init`'s plan (repo map, instruction files, guards). The import's own budget
 * already bounds the tree it copied; this is only a backstop, and `listed().truncated` says when it was reached.
 */
export const PLAN_LIST_CAP = 250_000;
/** One read answers at most this many characters (the model asks again with an offset). */
export const READ_CAP = 24_000;

/** Every secret shape in `text` replaced by a marker naming its kind. */
export function redactShapes(text: string): string {
  let out = text;
  for (const rule of SECRET_RULES) {
    out = out.replace(
      new RegExp(rule.pattern.source, `${rule.pattern.flags.replace('g', '')}g`),
      `[secret:${rule.id}]`,
    );
  }
  return out;
}

/** A bounded listing: the files, and whether the cap stopped it (a caller says so rather than going quiet). */
export interface Listing {
  readonly files: readonly RepoFileEntry[];
  readonly truncated: boolean;
}

/** A RepoSource that can also list one folder (the prefix pushed into the walk) and report a cut. */
export interface AnalysisSource extends RepoSource {
  /** Files under `prefix` (a folder such as `plugins/` or a path start; '' for all), at most `cap`, sorted. */
  listUnder(prefix: string, cap: number, signal: AbortSignal): Promise<Listing>;
  /** What the last full `list()` gave `/init`: how many files, and whether PLAN_LIST_CAP cut it. */
  listed(): { readonly files: number; readonly truncated: boolean } | null;
}

/** The folder a prefix starts in (`plugins/tab` → `plugins`) and the rest each name below it must start with. */
function prefixWalk(prefix: string): { readonly start: string; readonly name: string } {
  const clean = prefix.replace(/^\.?\/+/, '');
  const slash = clean.lastIndexOf('/');
  return slash < 0 ? { start: '', name: clean } : { start: clean.slice(0, slash), name: clean.slice(slash + 1) };
}

/** The project's folder as a RepoSource (no links, no `.git`, text only, size-capped). */
export function folderSource(root: string, dataFolder: string, planCap = PLAN_LIST_CAP): AnalysisSource {
  const SKIP = skipOf(dataFolder);
  let last: { files: number; truncated: boolean } | null = null;
  const walk = async (prefix: string, cap: number, signal: AbortSignal): Promise<Listing> => {
    const out: RepoFileEntry[] = [];
    let truncated = false;
    const { start, name } = prefixWalk(prefix);
    if (start.split('/').some((part) => SKIP.has(part)) || safeRelative(start === '' ? '.' : start) === null)
      return { files: [], truncated: false };
    const visit = async (dir: string, filter: string): Promise<void> => {
      const entries = await readdir(path.join(root, dir), { withFileTypes: true }).catch(() => []);
      for (const entry of entries.sort((a, b) => (a.name < b.name ? -1 : 1))) {
        signal.throwIfAborted();
        if (truncated) return;
        if (filter !== '' && !entry.name.startsWith(filter)) continue;
        const relative = dir === '' ? entry.name : `${dir}/${entry.name}`;
        if (entry.isSymbolicLink() || SKIP.has(entry.name)) continue;
        if (entry.isDirectory()) await visit(relative, '');
        else if (entry.isFile()) {
          if (out.length >= cap) {
            truncated = true;
            return;
          }
          const stat = await lstat(path.join(root, relative));
          out.push({ path: relative, size: stat.size, mtimeMs: stat.mtimeMs });
        }
      }
    };
    await visit(start, name);
    return { files: out, truncated };
  };
  return {
    async list(signal) {
      const listing = await walk('', planCap, signal);
      last = { files: listing.files.length, truncated: listing.truncated };
      return listing.files;
    },
    listUnder: (prefix, cap, signal) => walk(prefix, cap, signal),
    listed: () => last,
    async read(relative) {
      const safe = safeRelative(relative);
      if (safe === null || safe.split('/').some((part) => SKIP.has(part))) return null;
      const absolute = path.join(root, safe);
      const stat = await lstat(absolute).catch(() => null);
      if (stat === null || !stat.isFile() || stat.size > SCAN_MAX_BYTES) return null;
      const bytes = await readFile(absolute);
      if (bytes.subarray(0, 8000).includes(0)) return null;
      return redactShapes(bytes.toString('utf8'));
    },
  };
}

/** The analysis' source: the folder, then `/init`'s secret-path and block rules (on every listing and read). */
export function analysisSource(
  root: string,
  dataFolder: string,
  blocked: (path: string) => boolean,
  planCap = PLAN_LIST_CAP,
): AnalysisSource {
  const inner = folderSource(root, dataFolder, planCap);
  const outer = scanned(inner, blocked);
  return {
    ...outer,
    listed: () => inner.listed(),
    async listUnder(prefix, cap, signal) {
      const listing = await inner.listUnder(prefix, cap, signal);
      // The same secret-path and block rules as every other listing: `scanned` over this one listing.
      const files = await scanned(
        { list: () => Promise.resolve(listing.files), read: (one, signal) => inner.read(one, signal) },
        blocked,
      ).list(signal);
      return { files, truncated: listing.truncated };
    },
  };
}

const listInput = z.object({
  prefix: z.string().max(300).optional().describe('Only paths starting with this (a folder such as "docs/").'),
});
const readInput = z.object({
  path: z.string().min(1).max(4096).describe('A path from list_project_files.'),
  offset: z.number().int().min(0).optional().describe('Characters to skip (to read past the first part).'),
});

/** The two tools the analysis subagents read the project with (and nothing else). */
export function projectReadTools(source: AnalysisSource): ToolSet {
  return defineToolSet('import_analysis', () => [
    defineTool({
      name: 'list_project_files',
      description:
        'Lists the files of the project being imported (path and size in bytes), sorted. Secret files, the project’s ' +
        `blocked paths, .git and node_modules are never listed. At most ${String(LIST_CAP)} files per call: ` +
        '"truncated" true means there are more, so list a folder (prefix) to see the rest. It only reads.',
      input: listInput,
      inputJsonSchema: z.toJSONSchema(listInput),
      readOnly: true,
      effect: 'memory',
      tier: 1,
      target: (value) => value.prefix ?? 'all files',
      async execute(context, value) {
        const listing = await source.listUnder(value.prefix ?? '', LIST_CAP, context.signal);
        return {
          ok: true,
          value: {
            files: listing.files.map((file) => ({ path: file.path, bytes: file.size })),
            truncated: listing.truncated,
          },
        };
      },
    }),
    defineTool({
      name: 'read_project_file',
      description:
        'Reads one text file of the project being imported. Secret values are shown as [secret:…] markers and secret ' +
        `files are not readable. Answers at most ${String(READ_CAP)} characters from offset; "more" says if there is more.`,
      input: readInput,
      inputJsonSchema: z.toJSONSchema(readInput),
      readOnly: true,
      effect: 'memory',
      tier: 1,
      target: (value) => value.path,
      async execute(context, value) {
        const text = await source.read(value.path, context.signal);
        if (text === null) return { ok: false, reason: 'gap', message: `${value.path} cannot be read.` };
        const offset = value.offset ?? 0;
        return {
          ok: true,
          value: {
            path: value.path,
            text: text.slice(offset, offset + READ_CAP),
            more: text.length > offset + READ_CAP,
          },
        };
      },
    }),
  ]);
}
