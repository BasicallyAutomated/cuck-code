/**
 * Reading a file's symbols with tree-sitter (docs/architecture/knowledge-systems.md › Symbols). The parser is
 * `@vscode/tree-sitter-wasm` (MIT): the web-tree-sitter runtime and prebuilt grammars as WASM, so the engine needs no
 * native addon on any platform (scripts/native/engine-bundle.ts refuses those) and both the desktop sidecar and the
 * served container load the same files from the server's node_modules.
 *
 * Bounds: a file over MAX_PARSE_BYTES, a parse over PARSE_MS, a grammar that will not load or a tree that cannot be
 * read all answer `null`, and the caller uses the regex fallback (./regex-fallback.ts) instead, counted in status as
 * `symbols.fallback`. A parse never throws to the indexer.
 */
import { createRequire } from 'node:module';
import path from 'node:path';
import type { Language, Node, Parser } from '@vscode/tree-sitter-wasm';
import { castChunks, type ChunkUnit } from './cast.ts';
import { GRAMMAR_OF, isHeader, type CodeLanguage } from './languages.ts';
import { SPECS, field, type DefContext, type LanguageSpec } from './specs.ts';
import {
  DOC_CHARS,
  SIGNATURE_CHARS,
  type ExtractedImport,
  type ExtractedRef,
  type ExtractedSymbol,
  type FileAnalysis,
} from './types.ts';

/** A file larger than this is not parsed (the WASM heap would grow past what an index run should hold). */
export const MAX_PARSE_BYTES = 2 * 1024 * 1024;
/**
 * A parse taking longer is cancelled, and the walk gets as long again. Both run on the server's event loop (no worker
 * thread yet), so one pathological file holds every request for at most twice this; a parse first yields to what is
 * waiting.
 */
export const PARSE_MS = 1_000;

type TreeSitter = typeof import('@vscode/tree-sitter-wasm');

let runtime: Promise<{ readonly ts: TreeSitter; readonly dir: string } | null> | null = null;
const languages = new Map<string, Promise<Language | null>>();
const parsers = new Map<string, Parser>();

/** The runtime, loaded once (null when it cannot load: everything then falls back). */
function loadRuntime(): Promise<{ readonly ts: TreeSitter; readonly dir: string } | null> {
  runtime ??= (async () => {
    try {
      const require = createRequire(import.meta.url);
      const main = require.resolve('@vscode/tree-sitter-wasm');
      const ts = require(main) as TreeSitter;
      const dir = path.dirname(main);
      await ts.Parser.init({ locateFile: (file: string) => path.join(dir, file) });
      return { ts, dir };
    } catch {
      return null;
    }
  })();
  return runtime;
}

async function parserFor(language: CodeLanguage): Promise<Parser | null> {
  const grammar = GRAMMAR_OF[language];
  if (grammar === null) return null;
  const loaded = await loadRuntime();
  if (loaded === null) return null;
  let pending = languages.get(grammar);
  if (pending === undefined) {
    pending = loaded.ts.Language.load(path.join(loaded.dir, `tree-sitter-${grammar}.wasm`)).catch(() => null);
    languages.set(grammar, pending);
  }
  const lang = await pending;
  if (lang === null) return null;
  let parser = parsers.get(grammar);
  if (parser === undefined) {
    parser = new loaded.ts.Parser();
    parser.setLanguage(lang);
    parsers.set(grammar, parser);
  }
  return parser;
}

/** A node's last line (1-based): one ending at column 0 ends on the line before (a trailing newline is not a line). */
const lastLineOf = (node: Node): number =>
  node.endPosition.column === 0 && node.endPosition.row > node.startPosition.row
    ? node.endPosition.row
    : node.endPosition.row + 1;

const collapse = (value: string, max: number): string => {
  const one = value.replace(/\s+/g, ' ').trim();
  return one.length > max ? `${one.slice(0, max - 1)}…` : one;
};

/** The declaration up to its body (`function f(a: number): string`), or its first line. */
function signatureOf(node: Node, body: Node | null): string | null {
  const head =
    body !== null && body.startIndex > node.startIndex
      ? node.text.slice(0, body.startIndex - node.startIndex)
      : (node.text.split('\n')[0] ?? '');
  const value = collapse(head.replace(/[{:=]\s*$/, ''), SIGNATURE_CHARS);
  return value === '' ? null : value;
}

/** The doc comment just before a definition (`/** … *\/`, `///`, `#` runs) or a Python docstring. */
function docOf(node: Node, language: CodeLanguage, body: Node | null): string | null {
  if (language === 'python' && body !== null) {
    const first = body.namedChildren[0];
    const string = first?.type === 'expression_statement' ? first.namedChildren[0] : null;
    if (string?.type === 'string')
      return collapse(string.text.replace(/^[rbuf]*("""|'''|"|')|("""|'''|"|')$/gi, ''), DOC_CHARS);
    return null;
  }
  // The comment sits before the outermost wrapper (`export`, a decorator, a template).
  let anchor: Node = node;
  while (
    anchor.parent !== null &&
    ['export_statement', 'decorated_definition', 'template_declaration', 'lexical_declaration'].includes(
      anchor.parent.type,
    )
  )
    anchor = anchor.parent;
  if (anchor.type === 'variable_declarator' && anchor.parent !== null) anchor = anchor.parent;
  const lines: string[] = [];
  let previous = anchor.previousNamedSibling;
  while (
    previous !== null &&
    previous.type.includes('comment') &&
    previous.endPosition.row >= anchor.startPosition.row - 1 - lines.length
  ) {
    lines.unshift(previous.text);
    if (previous.text.startsWith('/*')) break;
    previous = previous.previousNamedSibling;
  }
  if (lines.length === 0) return null;
  const textValue = lines
    .join('\n')
    .replace(/^\s*\/\*\*?|\*\/\s*$/g, '')
    .replace(/^\s*(\*|\/\/\/?|#)\s?/gm, '')
    .trim();
  return textValue === '' ? null : collapse(textValue, DOC_CHARS);
}

interface Walk {
  readonly spec: LanguageSpec;
  readonly language: CodeLanguage;
  readonly context: Omit<DefContext, 'parentKind'>;
  readonly symbols: ExtractedSymbol[];
  readonly imports: ExtractedImport[];
  readonly refs: ExtractedRef[];
  /** node id → its symbol's index. */
  readonly symbolOf: Map<number, number>;
  readonly deadline: number;
}

function walk(state: Walk, node: Node, parent: number | null): void {
  if (Date.now() > state.deadline) throw new Error('parse budget');
  const imports = state.spec.imports(node);
  if (imports !== null) {
    for (const value of imports) state.imports.push({ ...value, line: node.startPosition.row + 1 });
    return;
  }
  const parentSymbol = parent === null ? null : state.symbols[parent];
  const def = state.spec.def(node, { ...state.context, parentKind: parentSymbol?.kind ?? null });
  let current = parent;
  if (def !== null && def.name !== '') {
    const scope = [parentSymbol?.qualifiedName, def.scope?.replace(/::/g, '.')].filter(
      (part): part is string => part !== undefined && part !== '',
    );
    const body = state.spec.body(node);
    const index = state.symbols.length;
    state.symbols.push({
      name: def.name,
      qualifiedName: [...scope, def.name].join('.'),
      kind: def.kind,
      signature: def.kind === 'test' || def.kind === 'route' ? null : signatureOf(node, body),
      doc: docOf(node, state.language, body),
      startLine: node.startPosition.row + 1,
      endLine: lastLineOf(node),
      exported: state.spec.exported(node, def.name),
      parent,
    });
    state.symbolOf.set(node.id, index);
    current = index;
  }
  for (const ref of state.spec.refs(node)) {
    if (ref.name !== '') state.refs.push({ from: current, ...ref, line: node.startPosition.row + 1 });
  }
  for (const child of node.namedChildren) if (child !== null) walk(state, child, current);
}

/** The symbol a top-level node stands for: itself, or the definition it wraps (`export class`, a decorator). */
function definitionWithin(node: Node, symbolOf: ReadonlyMap<number, number>): Node | null {
  if (symbolOf.has(node.id)) return node;
  for (const name of ['declaration', 'definition', 'value']) {
    const inner = field(node, name);
    if (inner !== null && symbolOf.has(inner.id)) return inner;
  }
  // `export const f = () => …` and `const A = 1`: the declarator inside the declaration.
  for (const child of node.namedChildren) {
    if (child === null) continue;
    if (symbolOf.has(child.id)) return child;
    for (const grand of child.namedChildren) if (grand !== null && symbolOf.has(grand.id)) return grand;
  }
  return null;
}

function unitsOf(nodes: readonly (Node | null)[], state: Walk): ChunkUnit[] {
  const out: ChunkUnit[] = [];
  for (const node of nodes) {
    if (node === null || node.type.includes('comment')) continue;
    const def = definitionWithin(node, state.symbolOf);
    const symbol = def === null ? null : (state.symbolOf.get(def.id) ?? null);
    const body = def === null ? null : state.spec.body(def);
    out.push({
      startLine: node.startPosition.row + 1,
      endLine: lastLineOf(node),
      symbol,
      scopeName: symbol === null ? null : (state.symbols[symbol]?.name ?? null),
      children: () => (body === null ? [] : unitsOf(body.namedChildren, state)),
    });
  }
  return out;
}

/** Reads one file with tree-sitter, or answers null (no grammar, too big, too slow, or the runtime failed). */
export async function analyzeWithTreeSitter(
  filePath: string,
  text: string,
  language: CodeLanguage,
  options: { readonly parseMs?: number } = {},
): Promise<FileAnalysis | null> {
  const spec = SPECS[language];
  if (spec === undefined || Buffer.byteLength(text) > MAX_PARSE_BYTES) return null;
  const parser = await parserFor(language);
  if (parser === null) return null;
  const budget = options.parseMs ?? PARSE_MS;
  // Let requests waiting on the event loop run before a synchronous parse and walk take it.
  await new Promise<void>((resolve) => setImmediate(resolve));
  const deadline = Date.now() + budget;
  let tree;
  try {
    tree = parser.parse(text, null, { progressCallback: () => Date.now() > deadline });
  } catch {
    return null;
  }
  if (tree === null) return null;
  const state: Walk = {
    spec,
    language,
    context: { header: isHeader(filePath), jsx: language === 'tsx' || filePath.endsWith('.jsx') },
    symbols: [],
    imports: [],
    refs: [],
    symbolOf: new Map(),
    deadline: deadline + budget,
  };
  try {
    walk(state, tree.rootNode, null);
    const chunks = castChunks(text, unitsOf(tree.rootNode.namedChildren, state));
    return {
      language,
      analyzer: `tree-sitter:${language}`,
      fallback: false,
      symbols: state.symbols,
      imports: state.imports,
      refs: state.refs,
      chunks,
    };
  } catch {
    return null;
  } finally {
    tree.delete();
  }
}
