/**
 * Instruction files and session settings (A2.17). Not a tool folder: these are what a session's SYSTEM PROMPT is made
 * of and how the person adjusts it, used by the host that builds the runtime.
 *
 *  - `loadInstructionSet` / `loadInstructions` (./load.ts) read what a session STARTS with, in Claude Code's
 *    precedence (later wins): the person's own user file, the root's `AGENTS.md` then `CLAUDE.md`, the unconditional
 *    rules files, each folder's `AGENTS.md` / `CLAUDE.md` down to the session's start folder, then `CLAUDE.local.md`.
 *    Rules with `paths:` frontmatter are conditional (./frontmatter.ts). Every file is capped and the set shares a
 *    budget drawn from the model's context window (./budget.ts): a cut is marked, a file that does not fit is named.
 *  - `createLazyInstructions` (./lazy.ts) loads the rest when the work reaches it: at each step boundary, the nested
 *    files from a touched path's folder up to the root and the conditional rules it matches, once per session.
 *  - `instructionSections` (./sections.ts) indexes a file's headings (levels 1–3) with their ranges and the always
 *    flag (`<!-- always -->` or frontmatter `always:`); `fitInstruction` (./fit.ts) gives a file over its share as
 *    its always sections, its start and that index (D15), and `createInstructionToolSet` (./tool.ts) is
 *    `read_instructions`, which loads one indexed section (or the index) through the loader's source.
 *  - `quickAdd` is the `#` shortcut: it appends one line to the right file (the project's CLAUDE.md, else AGENTS.md,
 *    else a new CLAUDE.md; `local` and `user` go to their own files).
 *  - `createModelChoices` keeps the model and effort a person picked per session and hands them to the loop, which
 *    puts them on the `ModelRequest`.
 */
import type { ToolHostPort } from '../../ports.ts';
import type { ModelEffort } from '../../loop/request.ts';

export {
  INSTRUCTION_NAMES,
  isAppFolder,
  loadInstructionSet,
  loadInstructions,
  renderInstructionFile,
  renderInstructions,
  renderOmitted,
  type ConditionalRule,
  type InstructionFile,
  type InstructionOptions,
  type InstructionScope,
  type InstructionSet,
} from './load.ts';
export {
  DEFAULT_CONTEXT_WINDOW_TOKENS,
  FILE_CHARS,
  INSTRUCTION_SHARE,
  ROOT_FILE_CHARS,
  START_SHARE,
  cutMarker,
  cutTo,
  instructionBudget,
} from './budget.ts';
export { expandBraces, matchesRule, parseFrontmatter, type Frontmatter } from './frontmatter.ts';
export {
  ALWAYS_MARKER,
  INSTRUCTION_SECTION_MAX_LEVEL,
  READ_INSTRUCTIONS_TOOL,
  instructionSections,
  type InstructionSection,
  type ReadInstructionsInput,
} from './sections.ts';
export {
  MAX_INDEX_ENTRIES,
  fitInstruction,
  headingKey,
  headingSlug,
  indexMarker,
  sectionsOf,
  type FitOptions,
  type FittedText,
  type SectionReader,
} from './fit.ts';
export {
  MAX_SECTION_CHARS,
  createInstructionToolSet,
  findSections,
  isInstructionPath,
  toolset,
  type InstructionToolAccess,
} from './tool.ts';
export {
  createLazyInstructions,
  foldersOf,
  globRoot,
  reachedPaths,
  type InstructionBoundary,
  type InstructionBoundaryCall,
  type LazyInstructionOptions,
  type LazyInstructionState,
} from './lazy.ts';

/** What loading needs: the project's files and, optionally, the person's own file outside the project. */
export interface InstructionSource {
  /** The file's text, or null when there is none. */
  read(path: string): Promise<string | null>;
  /** Root-relative paths matching a glob, sorted. */
  glob(pattern: string): Promise<readonly string[]>;
  /** The person's user-level file: its label and text, or null. */
  readUser(): Promise<{ readonly label: string; readonly content: string } | null>;
  /** Appends to the person's user-level file (the host decides where it lives). */
  appendUser?(line: string): Promise<string>;
  write(path: string, content: string): Promise<void>;
}

export type QuickAddScope = 'project' | 'local' | 'user';

/**
 * A `#` line typed in a composer or the terminal (Claude Code's shortcut), or null for anything else: `# note` goes to
 * the project's file, `#local note` to CLAUDE.local.md, `#user note` to the person's own file. A `##` heading, several
 * lines or an empty note are ordinary messages.
 */
export function parseQuickNote(line: string): { readonly scope: QuickAddScope; readonly note: string } | null {
  const text = line.trim();
  if (!text.startsWith('#') || text.startsWith('##') || text.includes('\n')) return null;
  const keyword = /^#(local|user)\b\s*/i.exec(text);
  const note = (keyword === null ? text.slice(1) : text.slice(keyword[0].length)).trim();
  if (note === '') return null;
  const scope: QuickAddScope = keyword === null ? 'project' : keyword[1]?.toLowerCase() === 'user' ? 'user' : 'local';
  return { scope, note };
}

/** The file a `#` line goes to, and what it becomes there. */
export async function quickAdd(
  source: InstructionSource,
  scope: QuickAddScope,
  note: string,
): Promise<{ readonly path: string; readonly created: boolean }> {
  const text = note.trim().replace(/^#\s*/, '');
  if (text === '' || text.includes('\n')) throw new Error('a quick note is one line');
  const line = `- ${text}`;
  if (scope === 'user') {
    if (source.appendUser === undefined) throw new Error('this host has no user instruction file');
    return { path: await source.appendUser(line), created: false };
  }
  const candidates = scope === 'local' ? ['CLAUDE.local.md'] : ['CLAUDE.md', 'AGENTS.md'];
  for (const path of candidates) {
    const existing = await source.read(path);
    if (existing !== null) {
      await source.write(path, `${existing.replace(/\n*$/, '')}\n${line}\n`);
      return { path, created: false };
    }
  }
  const path = candidates[0] ?? 'CLAUDE.md';
  await source.write(path, `${line}\n`);
  return { path, created: true };
}

/** The project half of an `InstructionSource` over a tool host (the user half is the host's own file access). */
export function hostInstructionSource(
  host: ToolHostPort,
  user: Pick<InstructionSource, 'readUser' | 'appendUser'>,
  signal: AbortSignal,
): InstructionSource {
  return {
    ...user,
    async read(path) {
      const result = await host.call({ tool: 'fs.read', input: { path } }, { signal });
      return result.ok ? result.output.content : null;
    },
    async glob(pattern) {
      const result = await host.call({ tool: 'fs.glob', input: { pattern, respectGitignore: false } }, { signal });
      return result.ok ? result.output.paths : [];
    },
    async write(path, content) {
      const stat = await host.call({ tool: 'fs.stat', input: { path } }, { signal });
      const baseEtag = stat.ok ? stat.output.etag : null;
      const result = await host.call({ tool: 'fs.write', input: { path, content, baseEtag } }, { signal });
      if (!result.ok) throw new Error(`${result.error.code}: ${result.error.message}`);
    },
  };
}

/** The slice of a file system an `InstructionSource` needs (the tool host's `HostFileSystem` fits it). */
export interface InstructionFileSystem {
  stat(path: string): Promise<{ readonly kind: string } | null>;
  readFile(path: string): Promise<Uint8Array>;
  readDir(path: string): Promise<readonly { readonly name: string; readonly kind: string }[]>;
  writeFile?(path: string, data: Uint8Array, options: { readonly createDirs: boolean }): Promise<void>;
}

/** The folder of a recursive markdown pattern (`.claude/rules` + "/**" + "/*.md"); null for any other pattern. */
function markdownTreeOf(pattern: string): string | null {
  const match = /^(.+)\/\*\*\/\*\.md$/.exec(pattern);
  return match?.[1] ?? null;
}

/**
 * An `InstructionSource` over a project folder read directly (the server's project folder on the hub, the CLI's
 * working folder), so loading the instructions never starts a sandbox or asks a tool host anything. Reads are
 * confined by the file system given; a missing or unreadable file is "none".
 */
export function fileSystemInstructionSource(
  fs: InstructionFileSystem,
  user: Pick<InstructionSource, 'readUser' | 'appendUser'> = { readUser: () => Promise.resolve(null) },
): InstructionSource {
  const decoder = new TextDecoder();
  const encoder = new TextEncoder();
  return {
    ...user,
    async read(path) {
      try {
        const stat = await fs.stat(path);
        if (stat?.kind !== 'file') return null;
        return decoder.decode(await fs.readFile(path));
      } catch {
        return null;
      }
    },
    async glob(pattern) {
      const root = markdownTreeOf(pattern);
      if (root === null) return [];
      const found: string[] = [];
      const walk = async (dir: string, depth: number): Promise<void> => {
        if (depth > 8) return;
        let entries: readonly { readonly name: string; readonly kind: string }[];
        try {
          entries = await fs.readDir(dir);
        } catch {
          return;
        }
        for (const entry of entries) {
          const path = `${dir}/${entry.name}`;
          if (entry.kind === 'dir') await walk(path, depth + 1);
          else if (entry.kind === 'file' && entry.name.endsWith('.md')) found.push(path);
        }
      };
      await walk(root, 0);
      return found.sort();
    },
    async write(path, content) {
      if (fs.writeFile === undefined) throw new Error('this folder is read-only here');
      await fs.writeFile(path, encoder.encode(content), { createDirs: true });
    },
  };
}

export interface ModelChoice {
  readonly modelId: string | null;
  readonly effort: ModelEffort | null;
}

/** Per-session model and effort: what `/model` and `/effort` set, read by the loop on every model call. */
export function createModelChoices(initial: ModelChoice = { modelId: null, effort: null }) {
  const choices = new Map<string, ModelChoice>();
  return {
    set(sessionId: string, patch: Partial<ModelChoice>): ModelChoice {
      const next = { ...(choices.get(sessionId) ?? initial), ...patch };
      choices.set(sessionId, next);
      return next;
    },
    get: (sessionId: string): ModelChoice => choices.get(sessionId) ?? initial,
    /** The loop's `modelChoice` hook. */
    forSession: (session: { readonly id: string }): ModelChoice => choices.get(session.id) ?? initial,
  };
}
