/**
 * The `files` folder (A2.11): read, write, edit, glob and grep, each ONE tool-host call, so the host's own rules
 * hold under every mode: paths stay inside the project, `.git/` and protected paths are never touched, a write or an
 * edit is checked against the content it was made from, and the host's gate (`gatedBy: 'host'`) decides edits.
 *
 * Behaviour follows Claude Code's file tools where the two overlap: `edit_file` replaces an exact string and REFUSES
 * an ambiguous one unless `replace_all` is set; `glob` and `grep` honour `.gitignore` and skip hidden and binary
 * files; `read_file` pages a large file by line, and says where the next page starts.
 */
import { defineTool, defineToolSet, type AgentToolResult } from '../types.ts';
import { hostCall, reviewOf } from '../shared/host-call.ts';
import { f, object } from '../shared/schema.ts';

const readInput = object({
  path: f.string('The file, relative to the project root.', { min: 1, max: 4096 }),
  offset: f.integer('First line to read, 1-based (default 1).', { min: 1 }).optional(),
  limit: f
    .integer('How many lines to read (default: as many as fit in one page).', { min: 1, max: 100_000 })
    .optional(),
});

const writeInput = object({
  path: f.string('The file, relative to the project root. Missing folders are created.', { min: 1, max: 4096 }),
  content: f.string('The whole new content of the file.'),
  overwrite: f
    .boolean(
      'Replace the file when it exists. Without it, writing over an existing file is refused: read it and edit_file instead.',
    )
    .optional(),
});

const editInput = object({
  path: f.string('The file, relative to the project root.', { min: 1, max: 4096 }),
  old_string: f.string(
    'The exact text to replace, including whitespace. It must occur exactly once unless replace_all is set.',
    { min: 1 },
  ),
  new_string: f.string('The text to put in its place.'),
  replace_all: f.boolean('Replace every occurrence (default false: an ambiguous match is refused).').optional(),
});

const globInput = object({
  pattern: f.string('A glob over paths: ** any folders, * within a name, ? one character, {a,b} alternatives.', {
    min: 1,
    max: 1000,
  }),
  path: f.string('Search below this folder (default the project root).').optional(),
  limit: f.integer('At most this many paths.', { min: 1, max: 5000 }).optional(),
});

const grepInput = object({
  pattern: f.string('A regular expression (no look-around or backreferences), or plain text with literal.', {
    min: 1,
    max: 1000,
  }),
  path: f.string('A file or folder to search (default the project root).').optional(),
  glob: f.string('Only files whose path matches this glob, such as **/*.ts.').optional(),
  literal: f.boolean('Treat the pattern as plain text.').optional(),
  ignore_case: f.boolean('Match case-insensitively.').optional(),
  context: f.integer('Lines of context around each match (0 to 10).', { min: 0, max: 10 }).optional(),
  output_mode: f
    .enum('matches (default): each line; files: the files with a match; count: matches per file.', [
      'matches',
      'files',
      'count',
    ])
    .optional(),
  limit: f.integer('At most this many results.', { min: 1, max: 500 }).optional(),
});

/** How many times `added` (or, when it is empty, `removed`) appears in the hunks' changed lines. */
function countIn(
  hunks: readonly { readonly lines: readonly string[] }[],
  added: string,
  removed: string,
): number | undefined {
  const [needle, sign] = added !== '' ? [added, '+'] : [removed, '-'];
  if (needle === '') return undefined;
  let count = 0;
  for (const hunk of hunks) {
    const side = hunk.lines
      .filter((line) => line.startsWith(sign))
      .map((line) => line.slice(1))
      .join('\n');
    count += side.split(needle).length - 1;
  }
  return count;
}

export interface ReadFileValue {
  readonly path: string;
  /** The lines asked for, each prefixed with its 1-based number and a tab, as a person reads a listing. */
  readonly content: string;
  readonly startLine: number;
  readonly endLine: number;
  readonly totalLines: number;
  /** Where to ask next (`offset`) when the file goes on; null at the end. */
  readonly nextOffset: number | null;
  readonly binary: boolean;
}

export const toolset = defineToolSet('files', () => [
  defineTool({
    name: 'read_file',
    description:
      'Reads a text file from the project, with line numbers. Large files come in pages: when `nextOffset` is not null, ' +
      'call again with that `offset` to read on. Reads lines, not bytes; a binary file is refused (use read_image for pictures). ' +
      'Paths outside the project are refused.',
    input: readInput.schema,
    inputJsonSchema: readInput.json,
    readOnly: true,
    effect: 'edit',
    tier: 1,
    gatedBy: 'host',
    target: (input) => input.path,
    async execute(context, input): Promise<AgentToolResult<ReadFileValue>> {
      const read = await hostCall(context, 'fs.read', {
        path: input.path,
        ...(input.offset === undefined ? {} : { offset: input.offset }),
        ...(input.limit === undefined ? {} : { limit: input.limit }),
      });
      if (!read.ok) return read;
      const out = read.value;
      if (out.binary)
        return {
          ok: false,
          reason: 'failed',
          message: 'the file is binary; read_file reads text (read_image reads pictures)',
        };
      // An offset past the last line says so (2026-11-26: it answered empty with `nextOffset: 1`, which read as
      // "start again from the top").
      if (input.offset !== undefined && out.content === '' && input.offset > out.totalLines)
        return {
          ok: false,
          reason: 'invalid',
          message: `offset ${String(input.offset)} is past the end: ${out.path} has ${String(out.totalLines)} lines. Read from an offset of at most ${String(Math.max(1, out.totalLines))}.`,
        };
      rememberVersion(context, out.path, out.etag);
      const lines = out.content === '' ? [] : out.content.split('\n');
      const numbered = lines.map((line, index) => `${String(out.startLine + index)}\t${line}`).join('\n');
      const more = out.endLine < out.totalLines;
      const value: ReadFileValue = {
        path: out.path,
        content: numbered,
        startLine: out.startLine,
        endLine: out.endLine,
        totalLines: out.totalLines,
        nextOffset: more ? out.endLine + 1 : null,
        binary: false,
      };
      return { ok: true, value };
    },
  }),
  defineTool({
    name: 'write_file',
    description:
      'Creates a file with the given content (missing folders are created). Writing over an existing file is refused ' +
      'unless `overwrite` is true; to change part of a file use edit_file. The host checks the file did not change ' +
      'between its check and the write, and refuses protected paths.',
    input: writeInput.schema,
    inputJsonSchema: writeInput.json,
    readOnly: false,
    effect: 'edit',
    tier: 1,
    gatedBy: 'host',
    target: (input) => input.path,
    async execute(context, input): Promise<AgentToolResult<unknown>> {
      const stat = await hostCall(context, 'fs.stat', { path: input.path });
      const existing = stat.ok && stat.value.etag !== null ? stat.value : null;
      // Over an existing file: when told to, or when it is the version this session last read or wrote (Claude Code's
      // read-before-write rule; test 5d, 2026-11-28: 9 of its 24 failed calls were a rewrite of a file it had just read,
      // refused for the missing flag). A file it never saw, or one that changed since, still needs `overwrite`.
      if (existing !== null && (input.overwrite === true || seenVersion(context, existing.path) === existing.etag)) {
        const written = await hostCall(context, 'fs.write', {
          path: input.path,
          content: input.content,
          baseEtag: existing.etag ?? '',
        });
        if (written.ok) rememberVersion(context, written.value.path, written.value.etag);
        return written.ok
          ? { ok: true, value: { path: written.value.path, created: false, ...reviewOf(written.value) } }
          : written;
      }
      const written = await hostCall(context, 'fs.write', { path: input.path, content: input.content, baseEtag: null });
      if (!written.ok && written.reason === 'failed' && /^(conflict|already_exists)/.test(written.message))
        return {
          ok: false,
          reason: 'refused',
          message:
            'the file already exists and this session has not read this version of it: read it first (then write_file ' +
            'replaces it), use edit_file, or pass overwrite',
        };
      if (written.ok) rememberVersion(context, written.value.path, written.value.etag);
      return written.ok
        ? { ok: true, value: { path: written.value.path, created: written.value.created, ...reviewOf(written.value) } }
        : written;
    },
  }),
  defineTool({
    name: 'edit_file',
    description:
      'Replaces an exact piece of text in a file. `old_string` must match the file exactly (whitespace included) and ' +
      'occur ONCE; an ambiguous or missing match is refused and nothing changes, so include enough surrounding lines to ' +
      'be unique, or pass replace_all to change every occurrence. The edit is applied to the content as it is now.',
    input: editInput.schema,
    inputJsonSchema: editInput.json,
    readOnly: false,
    effect: 'edit',
    tier: 1,
    gatedBy: 'host',
    target: (input) => input.path,
    async execute(context, input): Promise<AgentToolResult<unknown>> {
      if (input.old_string === input.new_string)
        return { ok: false, reason: 'invalid', message: 'old_string and new_string are the same' };
      const stat = await hostCall(context, 'fs.stat', { path: input.path });
      if (!stat.ok) return stat;
      if (stat.value.etag === null) return { ok: false, reason: 'failed', message: 'that path is not a file' };
      const edited = await hostCall(context, 'fs.edit', {
        path: input.path,
        baseEtag: stat.value.etag,
        edits: [
          {
            oldText: input.old_string,
            newText: input.new_string,
            ...(input.replace_all === true ? { replaceAll: true } : {}),
          },
        ],
      });
      if (!edited.ok) {
        if (!edited.message.startsWith('edit_no_match')) return edited;
        // Where the closest text is, with its line numbers, so the next try needs no re-read (test 5d: 12 of its 24
        // failed calls were an edit written from memory against a file that had moved on).
        const read = await hostCall(context, 'fs.read', { path: input.path });
        const hint = read.ok && !read.value.binary ? closestText(read.value.content, input.old_string) : null;
        return hint === null
          ? edited
          : {
              ok: false,
              reason: edited.reason,
              message: `${edited.message}. The closest text in ${input.path} is at lines ${String(hint.start)}-${String(hint.end)}:\n${hint.text}\nCopy old_string from there exactly (whitespace included).`,
            };
      }
      rememberVersion(context, edited.value.path, edited.value.etag);
      const changed = edited.value.hunks.reduce(
        (count, hunk) => count + hunk.lines.filter((line) => line.startsWith('+') || line.startsWith('-')).length,
        0,
      );
      // With replace_all, how many places changed (2026-11-26: it answered `hunks: 1` for twelve replacements next to
      // each other, and the agent re-read the file to check). Counted on the added side (the removed side for a deletion).
      const replacements =
        input.replace_all === true ? countIn(edited.value.hunks, input.new_string, input.old_string) : undefined;
      return {
        ok: true,
        value: {
          path: edited.value.path,
          hunks: edited.value.hunks.length,
          changedLines: changed,
          ...(replacements === undefined ? {} : { replacements }),
          ...reviewOf(edited.value),
        },
      };
    },
  }),
  defineTool({
    name: 'glob',
    description:
      'Finds files by path pattern (`src/**/*.ts`). Honours .gitignore and skips hidden files. Returns files only, sorted; ' +
      '`truncated` says there were more than the limit.',
    input: globInput.schema,
    inputJsonSchema: globInput.json,
    readOnly: true,
    effect: 'edit',
    tier: 1,
    gatedBy: 'host',
    target: (input) => input.pattern,
    async execute(context, input) {
      const found = await hostCall(context, 'fs.glob', {
        pattern: input.pattern,
        ...(input.path === undefined ? {} : { path: input.path }),
        ...(input.limit === undefined ? {} : { limit: input.limit }),
      });
      return found.ok ? { ok: true, value: found.value } : found;
    },
  }),
  defineTool({
    name: 'grep',
    description:
      'Searches file contents like ripgrep: .gitignore respected, hidden and binary files skipped. By default returns each ' +
      'matching line with its file, line and column; output_mode "files" lists only the files, "count" the matches per file. ' +
      'No look-around or backreferences in the pattern.',
    input: grepInput.schema,
    inputJsonSchema: grepInput.json,
    readOnly: true,
    effect: 'edit',
    tier: 1,
    gatedBy: 'host',
    target: (input) => input.pattern,
    async execute(context, input) {
      const found = await hostCall(context, 'fs.grep', {
        pattern: input.pattern,
        ...(input.path === undefined ? {} : { path: input.path }),
        ...(input.glob === undefined ? {} : { glob: input.glob }),
        ...(input.literal === undefined ? {} : { literal: input.literal }),
        ...(input.ignore_case === undefined ? {} : { ignoreCase: input.ignore_case }),
        ...(input.context === undefined ? {} : { context: input.context }),
        ...(input.output_mode === undefined ? {} : { outputMode: input.output_mode }),
        ...(input.limit === undefined ? {} : { limit: input.limit }),
      });
      return found.ok ? { ok: true, value: found.value } : found;
    },
  }),
]);

/**
 * The version (etag) of each file this session last read or wrote, so write_file may replace a file it has seen
 * unchanged (Claude Code's read-before-write rule). Per session id, bounded: the oldest sessions are forgotten first.
 */
const SEEN_SESSIONS = 200;
const SEEN_FILES = 2_000;
const seen = new Map<string, Map<string, string>>();

function rememberVersion(context: { readonly session: { readonly id: string } }, path: string, etag: string): void {
  let files = seen.get(context.session.id);
  if (files === undefined) {
    files = new Map();
    seen.set(context.session.id, files);
    if (seen.size > SEEN_SESSIONS) {
      const oldest = seen.keys().next().value;
      if (oldest !== undefined) seen.delete(oldest);
    }
  }
  files.delete(path);
  files.set(path, etag);
  if (files.size > SEEN_FILES) {
    const oldest = files.keys().next().value;
    if (oldest !== undefined) files.delete(oldest);
  }
}

function seenVersion(context: { readonly session: { readonly id: string } }, path: string): string | null {
  return seen.get(context.session.id)?.get(path) ?? null;
}

/** The closest run of lines to `wanted` in `content` (most lines in common, ignoring indentation), or null. */
export function closestText(
  content: string,
  wanted: string,
): { readonly start: number; readonly end: number; readonly text: string } | null {
  const lines = content.split('\n');
  const want = wanted.split('\n').map((line) => line.trim());
  const span = Math.max(1, Math.min(want.length, 60));
  const wanted_ = new Set(want.filter((line) => line !== ''));
  if (wanted_.size === 0) return null;
  let best = -1;
  let bestScore = 0;
  for (let at = 0; at + 1 <= lines.length; at += 1) {
    let score = 0;
    for (let k = 0; k < span && at + k < lines.length; k += 1)
      if (wanted_.has((lines[at + k] ?? '').trim()) && (lines[at + k] ?? '').trim() !== '') score += 1;
    if (score > bestScore) {
      bestScore = score;
      best = at;
    }
  }
  if (best < 0) return null;
  const start = Math.max(0, best - 2);
  const end = Math.min(lines.length, best + span + 2);
  const text = lines
    .slice(start, end)
    .map((line, index) => `${String(start + index + 1)}\t${line}`)
    .join('\n');
  return { start: start + 1, end, text };
}
