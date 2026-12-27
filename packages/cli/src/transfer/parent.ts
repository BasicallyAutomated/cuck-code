/**
 * Parent folder sources (D12; src/api/contract/claude-transfer.ts › ClaudeParentMatchReason): a repo inside a folder
 * that has its own Claude Code folder (any ancestor up to, not including, the home folder; never a filesystem root)
 * gets that folder's items that worked in the repo offered, found by:
 *
 *  - a transcript whose working folder (`cwd`) is inside the repo, or whose tool calls name paths inside it at least
 *    CLAUDE_PARENT_TOOL_PATH_THRESHOLD times;
 *  - a note that names the repo's path, or its folder's name;
 *  - a workflow run whose agents worked in the repo (their transcripts name it).
 *
 * Read only. A transcript can be hundreds of megabytes, so it is searched in chunks for the repo's path and only the
 * lines that hold it are parsed (a line that names no part of the repo cannot match).
 */
import { open, realpath } from 'node:fs/promises';
import path from 'node:path';
import {
  CLAUDE_PARENT_TOOL_PATH_THRESHOLD,
  claudeTransferShortId,
  type ClaudeParentMatchReason,
  type ClaudeTransferItemKind,
} from '../../../../src/api/contract/index.ts';
import { findRuns } from './collect-workflows.ts';
import { findClaudeProject } from './discover.ts';
import { entries, jsonLine, readHead, stringOf } from './read.ts';

const SESSION_FILE = /^([A-Za-z0-9._-]+)\.jsonl$/;
const MEMORY_INDEX = 'MEMORY.md';
const CHUNK = 4 * 1024 * 1024;
/** A line longer than this with no newline is skipped (a transcript's line is a JSON event, never this long). */
const MAX_LINE = 64 * 1024 * 1024;

export interface ParentItem {
  readonly kind: Extract<ClaudeTransferItemKind, 'memory' | 'transcript' | 'workflow_run'>;
  /** A note's file name, a session id or a run id. */
  readonly id: string;
  readonly reasons: readonly ClaudeParentMatchReason[];
}

export interface ParentSource {
  /** The ancestor folder (as named above the repo). */
  readonly path: string;
  readonly dir: string;
  readonly slug: string;
  /** Levels above the repo root (1 = its parent). */
  readonly depth: number;
  readonly items: readonly ParentItem[];
}

/** The repo's ancestors, nearest first, up to (not including) `home`; never a filesystem root. */
export function ancestorsOf(repo: string, home: string | null): string[] {
  const out: string[] = [];
  let current = path.dirname(repo);
  while (current !== path.dirname(current)) {
    if (home !== null && path.resolve(current) === path.resolve(home)) break;
    out.push(current);
    current = path.dirname(current);
  }
  return out;
}

/** Whether `folder` is the repo (any of its spellings) or inside it. */
const insideAny = (folder: string, repos: readonly string[]): boolean =>
  repos.some((repo) => folder === repo || folder.startsWith(`${repo}/`) || folder.startsWith(`${repo}${path.sep}`));

/** Whether `text` names a path inside one of `repos` (the repo itself, or `<repo>/…`). */
const namesInside = (text: string, repos: readonly string[]): boolean =>
  repos.some((repo) => {
    for (let at = text.indexOf(repo); at >= 0; at = text.indexOf(repo, at + 1)) {
      const next = text.charAt(at + repo.length);
      if (next === '' || next === '/' || next === '\\' || next === '"' || next === "'" || next === '`') return true;
    }
    return false;
  });

/** The lines of a file that contain any of `needles`, read in chunks (lines without one are never decoded). */
export async function* linesWith(absolute: string, needles: readonly string[]): AsyncGenerator<string> {
  const wanted = needles.filter((needle) => needle !== '').map((needle) => Buffer.from(needle, 'utf8'));
  if (wanted.length === 0) return;
  const handle = await open(absolute, 'r');
  try {
    let carry: Buffer = Buffer.alloc(0);
    for (;;) {
      const chunk = Buffer.alloc(CHUNK);
      const { bytesRead } = await handle.read(chunk, 0, CHUNK, null);
      const done = bytesRead === 0;
      const buffer = Buffer.concat([carry, chunk.subarray(0, bytesRead)]);
      const end = done ? buffer.length : buffer.lastIndexOf(0x0a) + 1;
      const region = buffer.subarray(0, end);
      const seen = new Set<number>();
      for (const needle of wanted) {
        for (let at = region.indexOf(needle); at >= 0;) {
          const start = region.lastIndexOf(0x0a, at) + 1;
          let stop = region.indexOf(0x0a, at);
          if (stop < 0) stop = region.length;
          if (!seen.has(start)) {
            seen.add(start);
            yield region.toString('utf8', start, stop);
          }
          at = region.indexOf(needle, stop);
        }
      }
      carry = Buffer.from(buffer.subarray(end));
      if (carry.length > MAX_LINE) carry = Buffer.alloc(0);
      if (done) break;
    }
  } finally {
    await handle.close();
  }
}

const record = (value: unknown): Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};

/** One transcript's match: its working folder inside the repo, or enough tool calls naming paths inside it. */
async function matchTranscript(absolute: string, repos: readonly string[]): Promise<ClaudeParentMatchReason[]> {
  let cwdInside = false;
  let toolPaths = 0;
  for await (const line of linesWith(absolute, repos)) {
    const event = jsonLine(line);
    if (event === null) continue;
    const cwd = stringOf(event['cwd']);
    if (cwd !== null && insideAny(cwd, repos)) cwdInside = true;
    const content = record(event['message'])['content'];
    for (const block of Array.isArray(content) ? (content as unknown[]) : []) {
      const item = record(block);
      if (item['type'] === 'tool_use' && namesInside(JSON.stringify(item['input'] ?? null), repos)) toolPaths += 1;
    }
  }
  const reasons: ClaudeParentMatchReason[] = [];
  if (cwdInside) reasons.push('cwd_inside');
  if (toolPaths >= CLAUDE_PARENT_TOOL_PATH_THRESHOLD) reasons.push('tool_paths');
  return reasons;
}

const escape = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** A note's match: it names the repo's path, or its folder's name as a whole word. */
export function matchNote(text: string, repos: readonly string[], folderName: string): ClaudeParentMatchReason[] {
  if (namesInside(text, repos)) return ['names_repo_path'];
  if (folderName.length >= 3 && new RegExp(`(?<![\\w-])${escape(folderName)}(?![\\w-])`).test(text))
    return ['names_repo_folder'];
  return [];
}

/** A run's match: one of its agents' transcripts (or its journal) works in the repo. */
async function matchRun(runDir: string, repos: readonly string[]): Promise<ClaudeParentMatchReason[]> {
  const files = (await entries(runDir)).files.filter(
    (name) => name === 'journal.jsonl' || (name.startsWith('agent-') && name.endsWith('.jsonl')),
  );
  for (const name of files)
    for await (const line of linesWith(path.join(runDir, name), repos)) {
      const event = jsonLine(line);
      const cwd = stringOf(event?.['cwd']);
      if ((cwd !== null && insideAny(cwd, repos)) || namesInside(line, repos)) return ['agents_worked_in'];
    }
  return [];
}

/**
 * Every ancestor's Claude Code folder with the items that worked in the repo (an ancestor whose folder matched
 * nothing is left out). `home` is the person's home folder: it and anything above it are never looked at.
 */
export async function findParentSources(
  claudeHome: string,
  repo: string,
  home: string | null,
): Promise<ParentSource[]> {
  const real = await realpath(repo).catch(() => repo);
  const repos = [...new Set([repo, real])];
  const folderName = path.basename(real);
  const realHome = home === null ? null : await realpath(home).catch(() => home);
  const out: ParentSource[] = [];
  const seenDirs = new Set<string>();
  const ancestors = ancestorsOf(real, realHome);
  for (const [index, ancestor] of ancestors.entries()) {
    const found = await findClaudeProject(claudeHome, ancestor);
    if (found === null || seenDirs.has(found.dir)) continue;
    seenDirs.add(found.dir);
    const items: ParentItem[] = [];
    const listing = await entries(found.dir);
    for (const name of listing.files) {
      const sessionId = SESSION_FILE.exec(name)?.[1];
      if (sessionId === undefined) continue;
      const reasons = await matchTranscript(path.join(found.dir, name), repos);
      if (reasons.length > 0) items.push({ kind: 'transcript', id: sessionId, reasons });
    }
    const memory = path.join(found.dir, 'memory');
    for (const name of (await entries(memory)).files) {
      if (!name.endsWith('.md') || name === MEMORY_INDEX) continue;
      const reasons = matchNote((await readHead(path.join(memory, name), 512 * 1024)).text, repos, folderName);
      if (reasons.length > 0) items.push({ kind: 'memory', id: name, reasons });
    }
    for (const run of await findRuns(found.dir)) {
      const reasons = await matchRun(run.runDir, repos);
      if (reasons.length > 0) items.push({ kind: 'workflow_run', id: run.runId, reasons });
    }
    if (items.length > 0) out.push({ path: ancestor, dir: found.dir, slug: found.slug, depth: index + 1, items });
  }
  return out;
}

/** Whether an item is picked by `--parent-item` (its full id or short id), or every item (`--parent`). */
export function parentPicked(item: ParentItem, picked: 'none' | 'all' | readonly string[]): boolean {
  if (picked === 'all') return true;
  if (picked === 'none') return false;
  const short = claudeTransferShortId(item.kind, item.id);
  return picked.some((id) => id === item.id || id === short);
}
