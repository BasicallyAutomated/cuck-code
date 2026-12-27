/**
 * The LAZY instruction layer (areas 2026-11-21, Claude Code parity): at each step boundary, beside the tripwires
 * (../../loop.ts), the paths the step's calls named — a read, a write, an edit, a glob's root, a grep's folder — bring
 * in the instruction files of the folders the work entered:
 *
 *  - every `AGENTS.md` / `CLAUDE.md` from the path's folder up to the root that the session did not load yet (outer
 *    first, so the nearer one reads last and wins), and
 *  - every conditional rules file (frontmatter `paths:`) one of whose globs matches the path,
 *
 * each ONCE per session, as an instruction notice after the step's results. Files are read live through the turn's
 * file source (the folder the tools act on), so an edit to a nested file reaches the next session that enters it.
 * What the session started with (./load.ts) is never repeated. Lazily loaded files count against the same budget
 * as the start's (./budget.ts): a file over its share is given as its always sections, its start and an index of its
 * headings (./fit.ts), and one that does not fit at all is named by path.
 *
 * The per-session state lives in a map the host may keep beyond one runtime (a host that builds a runtime per turn
 * passes one map that outlives them), like the fired tripwires.
 */
import { normalizeRelative } from '../../planning/paths.ts';
import type { AgentSession } from '../../types.ts';
import type { InstructionSource } from './index.ts';
import { FILE_CHARS, MIN_KEPT_CHARS } from './budget.ts';
import { fitInstruction } from './fit.ts';
import { matchesRule } from './frontmatter.ts';
import {
  INSTRUCTION_NAMES,
  fileIn,
  foldersDownTo,
  loadInstructionSet,
  readInstruction,
  renderInstructionFile,
  renderOmitted,
  type ConditionalRule,
  type InstructionFile,
} from './load.ts';

/** What one call of a step did, as the lazy layer needs it. */
export interface InstructionBoundaryCall {
  readonly tool: string;
  /** Root-relative paths the call named (`path`, `paths`). */
  readonly paths: readonly string[];
  /** The call's input, for a glob's pattern root. */
  readonly input?: unknown;
}

/** The loop's hook: the notices a step's calls bring in (none when nothing new was reached). */
export interface InstructionBoundary {
  notices(
    session: AgentSession,
    calls: readonly InstructionBoundaryCall[],
    signal: AbortSignal,
  ): Promise<readonly string[]>;
}

/** One session's lazy state. */
export interface LazyInstructionState {
  /** The start's knowledge, read once per session: its conditional rules and what it used of the budget. */
  conditional: readonly ConditionalRule[] | null;
  /** Instruction files the session has (at the start, or loaded since), and the ones named as not fitting. */
  readonly loaded: Set<string>;
  /** Folders already looked in. */
  readonly checked: Set<string>;
  usedChars: number;
  budgetChars: number;
}

export interface LazyInstructionOptions {
  readonly appFolder: string;
  /** The turn's file source: the folder the tools act on. Null: nothing is loaded. */
  readonly source: (session: AgentSession, signal: AbortSignal) => Promise<InstructionSource | null>;
  /** The session's start folder (its focus); the start loaded its folders' files. Default: the root. */
  readonly startDir?: (session: AgentSession, signal: AbortSignal) => Promise<string | null>;
  /** The session's total instruction budget in characters; default a 200k-token window's. */
  readonly budgetChars?: (session: AgentSession) => number;
  /** Per-session state; default: kept by this boundary. */
  readonly state?: Map<string, LazyInstructionState>;
}

const GLOB_CHARS = /[*?[{]/;

/** A glob's literal folder: `apps/server/**\/*.ts` → `apps/server`; null when it starts with a wildcard. */
export function globRoot(pattern: string): string | null {
  const parts = pattern.replaceAll('\\', '/').split('/');
  const literal: string[] = [];
  for (const part of parts.slice(0, -1)) {
    if (GLOB_CHARS.test(part)) break;
    literal.push(part);
  }
  if (literal.length === parts.length - 1 && parts.length > 0 && !GLOB_CHARS.test(parts.at(-1) ?? '')) {
    literal.push(parts.at(-1) ?? '');
  }
  return normalizeRelative(literal.join('/'));
}

/** The root-relative paths a step reached: what its calls named, and each glob's literal folder. */
export function reachedPaths(calls: readonly InstructionBoundaryCall[]): string[] {
  const out = new Set<string>();
  for (const call of calls) {
    for (const path of call.paths) {
      const normalized = normalizeRelative(path);
      if (normalized !== null) out.add(normalized);
    }
    if (call.tool === 'glob' && typeof call.input === 'object' && call.input !== null) {
      const input = call.input as Readonly<Record<string, unknown>>;
      const pattern = input['pattern'];
      if (typeof pattern !== 'string') continue;
      const root = globRoot(pattern);
      const base = typeof input['path'] === 'string' ? normalizeRelative(input['path']) : null;
      const joined = root === null ? base : base === null ? root : normalizeRelative(`${base}/${root}`);
      if (joined !== null) out.add(joined);
    }
  }
  return [...out];
}

/**
 * The folders a reached path stands in: each one from the root's child down to it, the path itself included when it
 * may be a folder (a glob's root, a grep's folder). A last segment with an extension (`x.ts`, `CLAUDE.md`) is a file:
 * looking for instruction files inside it would only cost reads (a round trip each on a client-hosted session).
 */
export function foldersOf(path: string): string[] {
  const folders = foldersDownTo(path);
  return /.\.[^./]+$/.test(path.slice(path.lastIndexOf('/') + 1)) ? folders.slice(0, -1) : folders;
}

/** The start of a notice. */
const NOTICE_HEAD =
  'Instructions for the part of the project this work just reached. They join the ones you started with; for ' +
  'files under their folder they win where the two disagree.';

export function createLazyInstructions(options: LazyInstructionOptions): InstructionBoundary & {
  readonly state: Map<string, LazyInstructionState>;
} {
  const state = options.state ?? new Map<string, LazyInstructionState>();

  async function stateOf(session: AgentSession, source: InstructionSource, signal: AbortSignal) {
    let current = state.get(session.id);
    if (current !== undefined && current.conditional !== null) return current;
    const startDir = (await options.startDir?.(session, signal).catch(() => null)) ?? null;
    const set = await loadInstructionSet(source, {
      appFolder: options.appFolder,
      startDir,
      ...(options.budgetChars === undefined ? {} : { budgetChars: options.budgetChars(session) }),
    });
    current = {
      conditional: set.conditional,
      loaded: new Set([...set.files.map((file) => file.path), ...set.omitted]),
      // The start looked in the root and each folder down to the focus: never again.
      checked: new Set(['', ...foldersDownTo(startDir)]),
      usedChars: set.usedChars,
      budgetChars: set.budgetChars,
    };
    state.set(session.id, current);
    return current;
  }

  return {
    state,
    async notices(session, calls, signal) {
      const reached = reachedPaths(calls);
      if (reached.length === 0) return [];
      const source = await options.source(session, signal).catch(() => null);
      if (source === null) return [];
      const current = await stateOf(session, source, signal);
      const named = new Set(reached);
      const found: (InstructionFile & { readonly always: readonly string[]; readonly lineOffset: number })[] = [];
      for (const path of reached) {
        for (const dir of foldersOf(path)) {
          if (current.checked.has(dir)) continue;
          current.checked.add(dir);
          for (const name of INSTRUCTION_NAMES) {
            const file = fileIn(dir, name);
            if (current.loaded.has(file)) continue;
            const read = await readInstruction(source, file);
            if (read === null) continue;
            current.loaded.add(file);
            // The model just read the file itself: it has it, word for word.
            if (named.has(file)) continue;
            found.push({
              scope: 'project',
              path: file,
              content: read.text,
              appliesUnder: dir,
              always: read.always,
              lineOffset: read.lineOffset,
            });
          }
        }
      }
      for (const rule of current.conditional ?? []) {
        if (current.loaded.has(rule.path) || !reached.some((path) => matchesRule(rule.globs, path))) continue;
        current.loaded.add(rule.path);
        if (named.has(rule.path)) continue;
        const read = await readInstruction(source, rule.path);
        if (read !== null)
          found.push({
            scope: 'rules',
            path: rule.path,
            content: read.text,
            paths: rule.globs,
            always: read.always,
            lineOffset: read.lineOffset,
          });
      }
      if (found.length === 0) return [];
      const kept: string[] = [];
      const omitted: string[] = [];
      for (const file of found) {
        const left = current.budgetChars - current.usedChars;
        const limit = Math.min(FILE_CHARS, left);
        if (limit < Math.min(file.content.length, MIN_KEPT_CHARS)) {
          omitted.push(file.path);
          continue;
        }
        const cut = fitInstruction(file.content, limit, file.path, {
          always: file.always,
          lineOffset: file.lineOffset,
        });
        current.usedChars += cut.text.length;
        kept.push(renderInstructionFile({ ...file, content: cut.text }));
      }
      const notices: string[] = [];
      if (kept.length > 0) notices.push([NOTICE_HEAD, ...kept].join('\n\n'));
      if (omitted.length > 0) notices.push(renderOmitted(omitted));
      return notices;
    },
  };
}
