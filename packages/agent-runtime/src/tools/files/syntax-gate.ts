/**
 * The syntax gate (round two, rank 1; docs/architecture/quality-gate.md): before `write_file` or `edit_file` lands, the
 * text the file WOULD have is parsed, and an edit whose result does not parse is REFUSED with the error and ±5 lines
 * around it. SWE-agent's ablation measured it (a linting edit command 18.0% vs 15.0% without): a broken edit that
 * lands costs the model several rounds to notice, and every edit after it builds on the break.
 *
 * Rules, each one a reason the gate never stands in the way of real work:
 *  - Only an edit that BREAKS a file is refused. A file that already did not parse is never held (the model may be
 *    fixing it one edit at a time), and neither is an edit the gate cannot reproduce (no match, an ambiguous match, a
 *    file too large to read whole): the edit tool itself answers those.
 *  - A file no parser covers passes through, and so does a parser that cannot run (no `typescript` package, no
 *    Python): never a refusal on a check that did not run.
 *  - Parsers: TypeScript's own parser for ts, tsx, mts, cts, js, jsx, mjs and cjs (`createSourceFile`, its
 *    `parseDiagnostics`: syntax only, never types); JSON (and JSONC: comments and trailing commas are accepted where a
 *    file allows them); more from the host (a server adds Python, ../../../../../server/features/quality/lanes/gate.ts).
 *  - The advisory diagnostics after an edit (../lsp/after-edit.ts) stay: they see types; this sees only syntax.
 */
import type { PreToolCall, PreToolVerdict, SyntaxGatePort } from '../../quality/ports.ts';
import { ALLOW } from '../../quality/ports.ts';
import type { ToolHostPort } from '../../ports.ts';

/** One syntax error, 1-based. */
export interface SyntaxProblem {
  readonly line: number;
  readonly column: number;
  readonly message: string;
}

/** What a parser answers: null (it parses), the first problem, or `unavailable` (the parser cannot run here). */
export type SyntaxAnswer = SyntaxProblem | null | 'unavailable';

export interface SyntaxParser {
  /** The language, as the refusal names it (`TypeScript`, `JSON`, `Python`). */
  readonly language: string;
  handles(path: string): boolean;
  parse(path: string, text: string, signal: AbortSignal): Promise<SyntaxAnswer>;
}

/** The file tools the gate reads (the `files` folder's; ./index.ts). */
export const GATED_TOOLS = ['write_file', 'edit_file'] as const;

/** Lines shown on each side of the problem. */
export const CONTEXT_LINES = 5;

const LONGEST_LINE = 240;

// ── TypeScript (and JavaScript) ──────────────────────────────────────────────────────────────────────────────

const TS_KIND: Readonly<Record<string, 'TS' | 'TSX' | 'JS' | 'JSX'>> = {
  ts: 'TS',
  mts: 'TS',
  cts: 'TS',
  tsx: 'TSX',
  js: 'JS',
  mjs: 'JS',
  cjs: 'JS',
  jsx: 'JSX',
};

const extensionOf = (path: string): string => {
  const name = path.slice(path.lastIndexOf('/') + 1);
  const dot = name.lastIndexOf('.');
  return dot <= 0 ? '' : name.slice(dot + 1).toLowerCase();
};

/** The part of TypeScript's API the gate uses (the package is optional: a host without it skips these files). */
interface TsDiagnostic {
  readonly start?: number;
  readonly messageText: unknown;
}
interface TsSourceFile {
  readonly parseDiagnostics?: readonly TsDiagnostic[];
  getLineAndCharacterOfPosition(position: number): { readonly line: number; readonly character: number };
}
interface TsApi {
  readonly ScriptTarget: { readonly Latest: number };
  readonly ScriptKind: Readonly<Record<'TS' | 'TSX' | 'JS' | 'JSX', number>>;
  createSourceFile(name: string, text: string, target: number, setParents: boolean, kind: number): TsSourceFile;
  flattenDiagnosticMessageText(text: unknown, newLine: string): string;
}

const isTsApi = (value: unknown): value is TsApi => {
  const api = value as Partial<TsApi> | null;
  return (
    typeof api?.createSourceFile === 'function' &&
    typeof api.flattenDiagnosticMessageText === 'function' &&
    typeof api.ScriptTarget?.Latest === 'number' &&
    typeof api.ScriptKind?.TSX === 'number'
  );
};

/** Where the TypeScript package comes from: an optional import (a host may pass its own loader). */
export type TsLoader = () => Promise<unknown>;

// A variable specifier keeps bundlers from pulling the compiler into a browser build of the runtime.
const TYPESCRIPT = 'typescript';
const importTypescript: TsLoader = () => import(/* @vite-ignore */ TYPESCRIPT);

export function typescriptParser(load: TsLoader = importTypescript): SyntaxParser {
  let api: Promise<TsApi | null> | null = null;
  const ts = (): Promise<TsApi | null> =>
    (api ??= load().then(
      (module) => {
        const candidate = (module as { default?: unknown }).default ?? module;
        return isTsApi(candidate) ? candidate : isTsApi(module) ? module : null;
      },
      () => null,
    ));
  return {
    language: 'TypeScript',
    handles: (path) => TS_KIND[extensionOf(path)] !== undefined,
    async parse(path, text) {
      const compiler = await ts();
      const kind = TS_KIND[extensionOf(path)];
      if (compiler === null || kind === undefined) return 'unavailable';
      const source = compiler.createSourceFile(
        path,
        text,
        compiler.ScriptTarget.Latest,
        false,
        compiler.ScriptKind[kind],
      );
      // `parseDiagnostics` is the parser's own list (syntax, never types); a compiler without it cannot answer.
      const found = source.parseDiagnostics;
      if (found === undefined) return 'unavailable';
      const first = found[0];
      if (first === undefined) return null;
      const at = source.getLineAndCharacterOfPosition(first.start ?? 0);
      return {
        line: at.line + 1,
        column: at.character + 1,
        message: compiler.flattenDiagnosticMessageText(first.messageText, '\n'),
      };
    },
  };
}

// ── JSON ─────────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * Files whose JSON may carry comments and trailing commas: TypeScript's and VS Code's configs, `.jsonc`, dev
 * containers, and the tools that read their JSON leniently (Biome, cspell, Deno, TypeDoc, Turborepo, ESLint, Babel).
 */
const JSONC_FILE =
  /(?:^|\/)(?:tsconfig[^/]*|jsconfig[^/]*|\.vscode\/[^/]*|[^/]*\.jsonc|\.?devcontainer(?:\/[^/]*)?|\.eslintrc|\.babelrc|turbo|biome|\.?cspell|deno|typedoc)(?:\.json)?$/i;

/** `text` without comments and trailing commas, strings kept as they are (JSONC → JSON). Lengths are kept. */
export function stripJsonComments(text: string): string {
  let out = '';
  let at = 0;
  while (at < text.length) {
    const char = text[at] ?? '';
    const next = text[at + 1] ?? '';
    if (char === '"') {
      let end = at + 1;
      while (end < text.length && text[end] !== '"') end += text[end] === '\\' ? 2 : 1;
      out += text.slice(at, end + 1);
      at = end + 1;
    } else if (char === '/' && next === '/') {
      while (at < text.length && text[at] !== '\n') {
        out += ' ';
        at += 1;
      }
    } else if (char === '/' && next === '*') {
      const end = text.indexOf('*/', at + 2);
      const stop = end === -1 ? text.length : end + 2;
      out += text.slice(at, stop).replace(/[^\n]/g, ' ');
      at = stop;
    } else {
      out += char;
      at += 1;
    }
  }
  // A comma before a closing bracket (spaces and newlines between) is dropped, its place kept.
  return out.replace(/,(\s*[}\]])/g, ' $1');
}

const positionOf = (text: string, offset: number): { line: number; column: number } => {
  const before = text.slice(0, Math.max(0, Math.min(offset, text.length)));
  const line = before.split('\n').length;
  return { line, column: offset - before.lastIndexOf('\n') };
};

/** The place V8 names in a JSON error (`at position 41`, or `(line 3 column 7)`), else the file's start. */
function jsonProblem(text: string, error: unknown): SyntaxProblem {
  const message = error instanceof Error ? error.message : 'not valid JSON';
  const lineColumn = /line (\d+) column (\d+)/.exec(message);
  if (lineColumn !== null)
    return { line: Number(lineColumn[1]), column: Number(lineColumn[2]), message: message.split('\n')[0] ?? message };
  const position = /position (\d+)/.exec(message);
  const at = positionOf(text, position === null ? 0 : Number(position[1]));
  return { ...at, message: message.split('\n')[0] ?? message };
}

export const jsonParser: SyntaxParser = {
  language: 'JSON',
  // Only files that ARE JSON by their name: an extensionless `.prettierrc`, `.eslintrc` or `.babelrc` may as well be
  // YAML, and is left alone.
  handles: (path) => /\.jsonc?$/i.test(path),
  parse(path, text) {
    if (text.trim() === '') return Promise.resolve(null);
    const lenient = JSONC_FILE.test(path);
    try {
      JSON.parse(lenient ? stripJsonComments(text) : text);
      return Promise.resolve(null);
    } catch (error) {
      return Promise.resolve(jsonProblem(text, error));
    }
  },
};

/** The parsers every runtime has. */
export const BUILT_IN_PARSERS: readonly SyntaxParser[] = [typescriptParser(), jsonParser];

// ── the edit's result ────────────────────────────────────────────────────────────────────────────────────────

/** What a gated call would do: the file, and the text it would have (null: the gate cannot tell; let it run). */
interface Planned {
  readonly path: string;
  /** The file's text now (null: it does not exist). */
  readonly before: string | null;
  readonly after: string;
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;

/** A file larger than this is not gated (it is read in pages up to here). */
export const MAX_GATED_BYTES = 4 * 1024 * 1024;
const MAX_PAGES = 64;

/**
 * The whole text of `path`, null when it does not exist, undefined when it cannot be read whole. A file longer than
 * one read is read on in pages (a large file is where a broken edit is likeliest), up to `MAX_GATED_BYTES`.
 */
async function readWhole(host: ToolHostPort, path: string, signal: AbortSignal): Promise<string | null | undefined> {
  const pages: string[] = [];
  let offset = 1;
  let bytes = 0;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const input = offset === 1 ? { path } : { path, offset };
    const result = await host.call({ tool: 'fs.read', input }, { signal }).catch(() => null);
    if (result === null) return undefined;
    if (!result.ok) return page === 0 && result.error.code === 'not_found' ? null : undefined;
    const out = result.output;
    if (out.binary || out.size > MAX_GATED_BYTES) return undefined;
    pages.push(out.content);
    bytes += out.content.length;
    if (out.endLine >= out.totalLines) return pages.join('\n');
    if (out.endLine < offset || bytes > MAX_GATED_BYTES) return undefined;
    offset = out.endLine + 1;
  }
  return undefined;
}

const occurrences = (text: string, needle: string): number => {
  if (needle === '') return 0;
  let count = 0;
  for (let at = text.indexOf(needle); at !== -1; at = text.indexOf(needle, at + needle.length)) count += 1;
  return count;
};

async function planned(call: PreToolCall): Promise<Planned | null> {
  const host = call.ports.toolHost;
  const input = call.call.input;
  if (host === null || !isRecord(input) || typeof input['path'] !== 'string') return null;
  const path = input['path'];
  if (call.call.name === 'write_file') {
    if (typeof input['content'] !== 'string') return null;
    const before = await readWhole(host, path, call.signal);
    if (before === undefined) return null;
    return { path, before, after: input['content'] };
  }
  const oldText = input['old_string'];
  const newText = input['new_string'];
  if (typeof oldText !== 'string' || typeof newText !== 'string' || oldText === newText) return null;
  const before = await readWhole(host, path, call.signal);
  if (before == null) return null;
  const found = occurrences(before, oldText);
  const all = input['replace_all'] === true;
  // No match or an ambiguous one: the edit tool refuses it with its own reason.
  if (found === 0 || (found > 1 && !all)) return null;
  return { path, before, after: all ? before.split(oldText).join(newText) : before.replace(oldText, () => newText) };
}

/** The refusal's text: what is wrong, where, ±5 lines of the RESULT with the line marked, and what to do. */
export function refusalMessage(path: string, language: string, problem: SyntaxProblem, after: string): string {
  const lines = after.split('\n');
  const first = Math.max(1, problem.line - CONTEXT_LINES);
  const last = Math.min(lines.length, problem.line + CONTEXT_LINES);
  const width = String(last).length;
  const shown: string[] = [];
  for (let number = first; number <= last; number += 1) {
    const text = (lines[number - 1] ?? '').slice(0, LONGEST_LINE);
    shown.push(`${number === problem.line ? '>' : ' '} ${String(number).padStart(width)} | ${text}`);
    if (number === problem.line) shown.push(`  ${' '.repeat(width)} | ${' '.repeat(Math.max(0, problem.column - 1))}^`);
  }
  return [
    `Not applied: the file would not parse as ${language} after this edit, so nothing was written.`,
    `${path}:${String(problem.line)}:${String(problem.column)} ${problem.message}`,
    ...shown,
    'Fix the edit (the lines above are the file as it WOULD be) and send it again. If this is one half of a larger ' +
      'change (opening a block another edit closes), make both halves in ONE edit: a larger old_string that takes ' +
      'in both places, or write_file with the whole new text.',
  ].join('\n');
}

export interface SyntaxGateOptions {
  /** The parsers, first match wins (default `BUILT_IN_PARSERS`). */
  readonly parsers?: readonly SyntaxParser[];
}

/** The syntax gate as the quality seam (switch `syntaxGate`; ../../quality/ports.ts › SyntaxGatePort). */
export function createSyntaxGate(options: SyntaxGateOptions = {}): SyntaxGatePort {
  const parsers = options.parsers ?? BUILT_IN_PARSERS;
  return {
    async check(call): Promise<PreToolVerdict> {
      if (!(GATED_TOOLS as readonly string[]).includes(call.call.name)) return ALLOW;
      // A tool of that name from another folder is not this gate's to read.
      if (call.tool !== null && call.tool.folder !== 'files') return ALLOW;
      const plan = await planned(call);
      if (plan === null) return ALLOW;
      const parser = parsers.find((candidate) => candidate.handles(plan.path));
      if (parser === undefined) return ALLOW;
      const problem = await parser.parse(plan.path, plan.after, call.signal);
      if (problem === null || problem === 'unavailable') return ALLOW;
      // Only an edit that breaks the file: one that did not parse before is the model's to fix as it goes.
      if (plan.before !== null && (await parser.parse(plan.path, plan.before, call.signal)) !== null) return ALLOW;
      return {
        allow: false,
        ruleId: 'quality.syntax',
        message: refusalMessage(plan.path, parser.language, problem, plan.after),
      };
    },
  };
}

/** The runtime's syntax gate, with the built-in parsers. */
export const syntaxGate: SyntaxGatePort = /* @__PURE__ */ createSyntaxGate();
