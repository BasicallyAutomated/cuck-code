/**
 * The analyzer registry (docs/architecture/knowledge-index.md › Chunking): every indexed file goes through the FIRST
 * analyzer that accepts it, which cuts it into chunks and may report its symbols, edges and import specifiers.
 *
 *   markdown    md, mdx, rst, txt, org: heading sections (a long one split at paragraphs), each with its heading path
 *   structured  small json, yaml, toml: top-level keys grouped
 *   code        a code file of a known language (../symbols/analyzer.ts): cAST chunks at its declarations, its
 *               symbols and its raw import / call edges (tree-sitter where a grammar ships, else the regex fallback)
 *   lines       anything else: blank-line blocks merged up to ~CHUNK_CHARS non-whitespace characters
 *
 * The systems / symbols lane (A5.39) owns this file: `code` is FIRST in `ANALYZERS`, `lines` stays the fallback.
 */
import type { EdgeKind, KnowledgeFileKind, SymbolKind } from '../../../../src/api/contract/index.ts';
import type { EdgeResolution } from '../index-tables.ts';
import { codeAnalyzer } from '../symbols/analyzer.ts';
import { chunkLines } from './chunk-lines.ts';
import { chunkMarkdown, chunkStructured } from './chunk-prose.ts';

/** About this many non-whitespace characters per chunk (Sweep and LlamaIndex measured ~1,500). */
export const CHUNK_CHARS = 1_500;

export interface AnalyzerInput {
  /** Root-relative POSIX. */
  readonly path: string;
  readonly language: string | null;
  readonly kind: KnowledgeFileKind;
  readonly text: string;
}

export interface AnalyzedChunk {
  /** 1-based, inclusive. */
  readonly startLine: number;
  readonly endLine: number;
  /** The raw slice of the file the agent reads. */
  readonly text: string;
  /** The Markdown heading path (`Architecture › Uploads`) or the scope chain (`Class › method`), or null. */
  readonly headingPath: string | null;
  /** The symbol the chunk holds (an index into `Analysis.symbols`), or null. */
  readonly symbol: number | null;
  /** Names of the symbols defined in the chunk (the FTS `symbols` column). */
  readonly symbolNames: readonly string[];
}

export interface AnalyzedSymbol {
  readonly name: string;
  /** The scope chain joined by `.` (`CostTrackingService.stampCosts`). */
  readonly qualifiedName: string;
  readonly kind: SymbolKind;
  readonly signature: string | null;
  readonly doc: string | null;
  readonly startLine: number;
  readonly endLine: number;
  readonly exported: boolean;
}

/** An edge as the analyzer saw it; `from` is the file or one of its symbols (an index into `symbols`). */
export interface AnalyzedEdge {
  readonly from: 'file' | { readonly symbol: number };
  readonly toType: 'file' | 'symbol' | 'external';
  /** A file id or symbol id once resolved; for `external`, the specifier (`npm:react`, `spec:./router`). */
  readonly toId: string;
  readonly kind: EdgeKind;
  readonly confidence: number;
  readonly resolution: EdgeResolution;
}

export interface Analysis {
  /** `markdown`, `lines`, `structured`, `tree-sitter:typescript` … (recorded on the file). */
  readonly analyzer: string;
  readonly chunks: readonly AnalyzedChunk[];
  readonly symbols: readonly AnalyzedSymbol[];
  readonly edges: readonly AnalyzedEdge[];
  /** Import specifiers as written (the chunk header's `imports:` line), at most a few dozen. */
  readonly imports: readonly string[];
  /** The symbols came from a fallback (no grammar, or the parse was too big): counted in status. */
  readonly fallback: boolean;
}

export interface Analyzer {
  readonly id: string;
  accepts(input: Pick<AnalyzerInput, 'path' | 'language' | 'kind'>): boolean;
  analyze(input: AnalyzerInput): Analysis | Promise<Analysis>;
}

const DOC_EXTENSIONS = /\.(md|mdx|markdown|rst|txt|org)$/i;
const STRUCTURED_EXTENSIONS = /\.(json|ya?ml|toml)$/i;
/** A structured file above this is cut by lines instead (its keys would be one huge group). */
const STRUCTURED_MAX_CHARS = 64 * 1024;

const markdown: Analyzer = {
  id: 'markdown',
  accepts: ({ path }) => DOC_EXTENSIONS.test(path),
  analyze: ({ text }) => ({
    analyzer: 'markdown',
    chunks: chunkMarkdown(text, CHUNK_CHARS),
    symbols: [],
    edges: [],
    imports: [],
    fallback: false,
  }),
};

const structured: Analyzer = {
  id: 'structured',
  accepts: ({ path }) => STRUCTURED_EXTENSIONS.test(path),
  analyze: ({ text }) => ({
    analyzer: text.length <= STRUCTURED_MAX_CHARS ? 'structured' : 'lines',
    chunks: text.length <= STRUCTURED_MAX_CHARS ? chunkStructured(text, CHUNK_CHARS) : chunkLines(text, CHUNK_CHARS),
    symbols: [],
    edges: [],
    imports: [],
    fallback: false,
  }),
};

const IMPORT_PATTERNS = [
  /^\s*import\s+(?:[^'"]*?\sfrom\s+)?['"]([^'"]+)['"]/gm,
  /^\s*export\s+[^'"]*?\sfrom\s+['"]([^'"]+)['"]/gm,
  /\brequire\(\s*['"]([^'"]+)['"]\s*\)/g,
  /^\s*from\s+([\w.]+)\s+import\b/gm,
  /^\s*import\s+([\w.]+)\s*$/gm,
  /^\s*#\s*include\s+["<]([^">]+)[">]/gm,
  /^\s*use\s+([\w:]+)/gm,
];

/** Import specifiers by regex (the header only; the symbols lane resolves real edges). */
export function importSpecifiers(text: string, max = 40): string[] {
  const head = text.slice(0, 32 * 1024);
  const found = new Set<string>();
  for (const pattern of IMPORT_PATTERNS) {
    for (const match of head.matchAll(pattern)) {
      if (match[1] !== undefined) found.add(match[1]);
      if (found.size >= max) return [...found];
    }
  }
  return [...found];
}

const lines: Analyzer = {
  id: 'lines',
  accepts: () => true,
  analyze: ({ text, kind }) => ({
    analyzer: 'lines',
    chunks: chunkLines(text, CHUNK_CHARS),
    symbols: [],
    edges: [],
    imports: kind === 'code' || kind === 'test' ? importSpecifiers(text) : [],
    // A code file cut by lines has no grammar here: its symbols (none) are the fallback's, counted in status.
    fallback: kind === 'code' || kind === 'test',
  }),
};

/** In order: the first analyzer that accepts a file analyzes it. `lines` accepts everything and stays last. */
export const ANALYZERS: readonly Analyzer[] = [codeAnalyzer, markdown, structured, lines];

export function analyzerFor(
  input: Pick<AnalyzerInput, 'path' | 'language' | 'kind'>,
  analyzers: readonly Analyzer[] = ANALYZERS,
): Analyzer {
  return analyzers.find((analyzer) => analyzer.accepts(input)) ?? lines;
}

/** The lines analyzer, for a file another analyzer gave up on (a parse too big or too slow). */
export const LINES_ANALYZER: Analyzer = lines;
