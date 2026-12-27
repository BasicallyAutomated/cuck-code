/**
 * Loading the instruction files a session STARTS with (A2.17, areas 2026-11-21), in Claude Code's precedence (the
 * first is the weakest, the last wins):
 *
 *  1. the person's own user file;
 *  2. the project root's `AGENTS.md`, then `CLAUDE.md` (the tool's own name wins over the generic one);
 *  3. the unconditional rules files, `.claude/rules/**` then the host app's `<app folder>/rules/**`, in name order;
 *  4. when the session has a START FOLDER (its focus), each folder from the root's child down to it: its `AGENTS.md`
 *     then `CLAUDE.md` (the nearer folder wins);
 *  5. `CLAUDE.local.md`, the person's private notes for this project.
 *
 * A rules file whose frontmatter has `paths:` is CONDITIONAL: it is not loaded here but returned for the lazy loader
 * (./lazy.ts), which loads it when a step touches a matching path. Frontmatter is stripped from every file. `@path`
 * lines import another file inside the project (up to five levels deep; a cycle or an escape is skipped).
 *
 * Every file is capped and the set shares a budget (./budget.ts); a file over its share is given as its always
 * sections, its start and an index of its headings (./fit.ts, D15), says so in its text and carries `truncated`, and
 * a file that does not fit at all is listed in `omitted`, never dropped silently. The root files' always sections
 * (up to their cap) are PROTECTED: they are set aside before the rest of the budget is shared out.
 */
import type { InstructionSource } from './index.ts';
import { parseFrontmatter } from './frontmatter.ts';
import { FILE_CHARS, MIN_KEPT_CHARS, ROOT_FILE_CHARS, START_SHARE, fairShares, instructionBudget } from './budget.ts';
import { fitInstruction, protectedChars } from './fit.ts';
import { instructionSections } from './sections.ts';

export type InstructionScope = 'user' | 'project' | 'rules' | 'local';

export interface InstructionFile {
  readonly scope: InstructionScope;
  /** Root-relative (project files) or a label such as `~/.acme/CLAUDE.md` (the user file). */
  readonly path: string;
  readonly content: string;
  /** A nested file's folder: it applies to the work under it. Absent for the root's files. */
  readonly appliesUnder?: string;
  /** A conditional rule's globs (loaded lazily, when the work touches a match). */
  readonly paths?: readonly string[];
  /** True when the file was cut to fit (its text ends with the cut marker). */
  readonly truncated?: boolean;
  /** Its length before any cut (with its imports). */
  readonly totalChars?: number;
}

/** A conditional rules file: loaded when a step touches a path matching one of its globs. */
export interface ConditionalRule {
  readonly path: string;
  readonly globs: readonly string[];
}

export interface InstructionOptions {
  /** The host app's project folder (`.acmecode`): its `rules/**` are rules files after `.claude/rules/`. */
  readonly appFolder: string;
  /** The session's start folder (its focus), root-relative; null or absent: the root. */
  readonly startDir?: string | null;
  /** The session's TOTAL instruction budget in characters (`instructionBudget`); default: a 200k-token window's. */
  readonly budgetChars?: number;
}

export interface InstructionSet {
  /** What the session starts with, in precedence order (the last wins), each cut to its share. */
  readonly files: readonly InstructionFile[];
  /** The conditional rules, for the lazy loader. */
  readonly conditional: readonly ConditionalRule[];
  /** Files that did not fit the start budget at all, by path. */
  readonly omitted: readonly string[];
  /** Characters the files took (what the lazy loader's budget is reduced by). */
  readonly usedChars: number;
  readonly budgetChars: number;
}

export const INSTRUCTION_NAMES = ['AGENTS.md', 'CLAUDE.md'] as const;
const MAX_IMPORT_DEPTH = 5;

export function dirOf(path: string): string {
  const cut = path.lastIndexOf('/');
  return cut < 0 ? '' : path.slice(0, cut);
}

/** `a/b/../c` → `a/c`; null when it climbs out of the root. */
function resolveInside(base: string, relative: string): string | null {
  const out: string[] = base === '' ? [] : base.split('/');
  for (const part of relative.split('/')) {
    if (part === '' || part === '.') continue;
    if (part === '..') {
      if (out.length === 0) return null;
      out.pop();
    } else out.push(part);
  }
  return out.join('/');
}

/** `a/b/c` → `['a', 'a/b', 'a/b/c']` (the root excluded); empty for the root. */
export function foldersDownTo(dir: string | null | undefined): string[] {
  if (dir === null || dir === undefined || dir === '') return [];
  const parts = dir.split('/').filter((part) => part !== '' && part !== '.');
  return parts.map((_, at) => parts.slice(0, at + 1).join('/'));
}

/** `dir/name`, or `name` at the root. */
export const fileIn = (dir: string, name: string): string => (dir === '' ? name : `${dir}/${name}`);

export async function withImports(
  source: InstructionSource,
  path: string,
  text: string,
  seen: ReadonlySet<string>,
  depth: number,
): Promise<string> {
  if (depth >= MAX_IMPORT_DEPTH) return text;
  const lines = text.split('\n');
  const out: string[] = [];
  let fenced = false;
  for (const line of lines) {
    if (line.trimStart().startsWith('```')) fenced = !fenced;
    const match = fenced ? null : /^@(\S+)\s*$/.exec(line.trim());
    if (match === null) {
      out.push(line);
      continue;
    }
    const target = resolveInside(dirOf(path), match[1] ?? '');
    if (target === null || seen.has(target)) continue;
    const imported = await source.read(target);
    if (imported === null) continue;
    out.push(
      await withImports(
        source,
        target,
        parseFrontmatter(imported.slice(0, ROOT_FILE_CHARS)).body,
        new Set([...seen, target]),
        depth + 1,
      ),
    );
  }
  return out.join('\n');
}

/** A file read for a session. */
export interface ReadInstruction {
  /** Frontmatter stripped, imports followed. */
  readonly text: string;
  /** A conditional rule's globs (frontmatter `paths:`), else null. */
  readonly paths: readonly string[] | null;
  /** The headings the frontmatter's `always:` lists (the block is gone from `text`). */
  readonly always: readonly string[];
  /** Lines the stripped frontmatter took: the text's line 1 is the file's line `1 + lineOffset`. */
  readonly lineOffset: number;
}

/**
 * The always headings of a file as written (./sections.ts reads both the `<!-- always -->` marker and the
 * frontmatter's `always:` list): the loader strips the frontmatter before fitting, so the list is carried beside.
 */
function frontmatterAlways(raw: string): readonly string[] {
  if (!/^\uFEFF?---/.test(raw)) return [];
  return instructionSections(raw)
    .filter((section) => section.always)
    .map((section) => section.heading);
}

/** A file's text as the model gets it: frontmatter stripped, imports followed. Null when missing or blank. */
export async function readInstruction(source: InstructionSource, path: string): Promise<ReadInstruction | null> {
  const raw = await source.read(path);
  if (raw === null || raw.trim() === '') return null;
  const { paths, body } = parseFrontmatter(raw);
  const lineOffset = body === raw ? 0 : Math.max(0, raw.split('\n').length - body.split('\n').length);
  const text = await withImports(source, path, body, new Set([path]), 0);
  return text.trim() === '' ? null : { text, paths, always: frontmatterAlways(raw), lineOffset };
}

interface Candidate {
  readonly scope: InstructionScope;
  readonly path: string;
  readonly text: string;
  readonly cap: number;
  readonly appliesUnder?: string;
  readonly always: readonly string[];
  readonly lineOffset: number;
}

/** The instruction files a session starts with, its conditional rules, and what did not fit. */
export async function loadInstructionSet(
  source: InstructionSource,
  options: InstructionOptions,
): Promise<InstructionSet> {
  if (!isAppFolder(options.appFolder)) throw new Error(`not an app folder: ${options.appFolder}`);
  const budgetChars = options.budgetChars ?? instructionBudget(null);
  const candidates: Candidate[] = [];
  const conditional: ConditionalRule[] = [];
  const add = async (scope: InstructionScope, path: string, cap: number, appliesUnder?: string): Promise<void> => {
    const read = await readInstruction(source, path);
    if (read === null) return;
    if (scope === 'rules' && read.paths !== null) {
      if (read.paths.length > 0) conditional.push({ path, globs: read.paths });
      return;
    }
    candidates.push({
      scope,
      path,
      text: read.text,
      cap,
      always: read.always,
      lineOffset: read.lineOffset,
      ...(appliesUnder === undefined ? {} : { appliesUnder }),
    });
  };
  const user = await source.readUser();
  if (user !== null && user.content.trim() !== '') {
    const body = parseFrontmatter(user.content).body;
    candidates.push({
      scope: 'user',
      path: user.label,
      text: body,
      cap: ROOT_FILE_CHARS,
      always: frontmatterAlways(user.content),
      lineOffset: body === user.content ? 0 : user.content.split('\n').length - body.split('\n').length,
    });
  }
  for (const name of INSTRUCTION_NAMES) await add('project', name, ROOT_FILE_CHARS);
  for (const pattern of ['.claude/rules/**/*.md', `${options.appFolder}/rules/**/*.md`]) {
    for (const path of await source.glob(pattern)) await add('rules', path, FILE_CHARS);
  }
  for (const dir of foldersDownTo(options.startDir))
    for (const name of INSTRUCTION_NAMES) await add('project', fileIn(dir, name), FILE_CHARS, dir);
  await add('local', 'CLAUDE.local.md', ROOT_FILE_CHARS);

  // A root file's always sections are set aside first (up to its cap); the rest of the start budget is shared fairly
  // over what each file wants beyond them.
  const wants = candidates.map((candidate) => Math.min(candidate.text.length, candidate.cap));
  const protect = candidates.map((candidate, at) =>
    candidate.cap === ROOT_FILE_CHARS && candidate.text.length > 0
      ? Math.min(wants[at] ?? 0, protectedChars(candidate.text, candidate.cap, candidate.always))
      : 0,
  );
  const reserved = protect.reduce((sum, chars) => sum + chars, 0);
  const shares = fairShares(
    wants.map((want, at) => want - (protect[at] ?? 0)),
    Math.max(0, Math.floor(budgetChars * START_SHARE) - reserved),
  );
  const files: InstructionFile[] = [];
  const omitted: string[] = [];
  let usedChars = 0;
  candidates.forEach((candidate, at) => {
    const kept = protect[at] ?? 0;
    const share = (shares[at] ?? 0) + kept;
    if (share < Math.min(candidate.text.length, MIN_KEPT_CHARS)) {
      omitted.push(candidate.path);
      return;
    }
    const cut = fitInstruction(candidate.text, share, candidate.path, {
      always: candidate.always,
      lineOffset: candidate.lineOffset,
      alwaysLimit: kept > 0 ? candidate.cap : share,
    });
    usedChars += cut.text.length;
    files.push({
      scope: candidate.scope,
      path: candidate.path,
      content: cut.text,
      ...(candidate.appliesUnder === undefined ? {} : { appliesUnder: candidate.appliesUnder }),
      ...(cut.truncated ? { truncated: true } : {}),
      totalChars: cut.totalChars,
    });
  });
  return { files, conditional, omitted, usedChars, budgetChars };
}

/** The unconditional files a session starts with, in precedence order (the first is the weakest, the last wins). */
export async function loadInstructions(
  source: InstructionSource,
  options: InstructionOptions,
): Promise<readonly InstructionFile[]> {
  return (await loadInstructionSet(source, options)).files;
}

/**
 * Whether `folder` can be a host app's project folder: one dot-folder at the project's root (`.acmecode`), never a path.
 * The host derives it from its brand (`appFolderOf`); the runtime never names a product.
 */
export const isAppFolder = (folder: string): boolean => /^\.[\p{L}\p{N}][\p{L}\p{N}._-]*$/u.test(folder);

/**
 * One file as the model sees it: its path first, then, for a nested file, the folder it applies under, or, for a
 * conditional rule, the paths it applies to, then its text.
 */
export function renderInstructionFile(file: InstructionFile): string {
  const head = [`## ${file.path}`];
  if (file.appliesUnder !== undefined && file.appliesUnder !== '') head.push(`(applies under ${file.appliesUnder}/)`);
  if (file.paths !== undefined && file.paths.length > 0)
    head.push(`(applies to files matching ${file.paths.join(', ')})`);
  return `${head.join('\n')}\n${file.content.trim()}`;
}

/** The files as one block for a system prompt, strongest last, each under its path. */
export function renderInstructions(files: readonly InstructionFile[]): string {
  if (files.length === 0) return '';
  return [
    "Instructions from the person's files. Follow them; where two disagree, the later one wins.",
    ...files.map(renderInstructionFile),
  ].join('\n\n');
}

/** The note listing files that were not loaded for want of budget (empty for none). */
export function renderOmitted(paths: readonly string[]): string {
  if (paths.length === 0) return '';
  return [
    "Instruction files NOT loaded: they did not fit this session's instruction budget. Read one with the file tool " +
      'when the work needs it:',
    ...paths.map((path) => `- ${path}`),
  ].join('\n');
}
