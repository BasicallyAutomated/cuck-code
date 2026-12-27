/**
 * The code analyzer in the index's registry (../index/analyzers.ts › ANALYZERS, first): a code file's cAST chunks,
 * its symbols, and its RAW edges. What a file imports and calls cannot be resolved while one file is read (the file
 * it names may not be indexed yet), so the edges this analyzer reports are placeholders the tag job resolves once the
 * whole base is known (../systems/jobs.ts › resolveEdges):
 *
 *   imports   file → external `spec:<specifier>` (`spec:<vector>` for a C system header), confidence 0
 *   calls …   file or symbol → external `ref:<receiver>.<name>` or `ref:<name>`, confidence 0
 *
 * Confidence 0 marks a raw edge: every reader (the tools, tagging) skips it and reads only resolved edges.
 */
import type { Analysis, AnalyzedEdge, Analyzer, AnalyzerInput } from '../index/analyzers.ts';
import { analyzeCode } from './analyze.ts';
import { languageOf } from './languages.ts';
import type { FileAnalysis, ImportKind } from './types.ts';

/** The prefix of a raw import edge's target, and of a raw reference's. */
export const RAW_IMPORT = 'spec:';
export const RAW_REF = 'ref:';
/** Import specifiers the chunk header lists, at most. */
const HEADER_IMPORTS = 40;

/** The raw target of an import: `spec:./b`, `spec:<vector>` for a system header, `spec:mod:x` for Rust's `mod x;`. */
export const rawImportId = (spec: string, system: boolean, kind: ImportKind = 'import'): string =>
  `${RAW_IMPORT}${system ? `<${spec}>` : kind === 'mod' ? `mod:${spec}` : spec}`;

/** Reads a raw import target back: the specifier, its kind, and whether it is a system header. */
export function parseRawImport(
  id: string,
): { readonly spec: string; readonly system: boolean; readonly kind: ImportKind } | null {
  if (!id.startsWith(RAW_IMPORT)) return null;
  const value = id.slice(RAW_IMPORT.length);
  if (value.startsWith('<') && value.endsWith('>')) return { spec: value.slice(1, -1), system: true, kind: 'include' };
  if (value.startsWith('mod:')) return { spec: value.slice(4), system: false, kind: 'mod' };
  return { spec: value, system: false, kind: value.includes('::') ? 'use' : 'import' };
}

/** Reads a raw reference target back: the receiver (or null) and the name. */
export function parseRawRef(id: string): { readonly receiver: string | null; readonly name: string } | null {
  if (!id.startsWith(RAW_REF)) return null;
  const value = id.slice(RAW_REF.length);
  const dot = value.lastIndexOf('.');
  return dot <= 0 ? { receiver: null, name: value } : { receiver: value.slice(0, dot), name: value.slice(dot + 1) };
}

/** A file analysis in the registry's shape (edges deduplicated: a pair and kind appear once). */
export function toRegistryAnalysis(analysis: FileAnalysis): Analysis {
  const edges = new Map<string, AnalyzedEdge>();
  const add = (edge: AnalyzedEdge) => {
    const from = edge.from === 'file' ? 'file' : String(edge.from.symbol);
    edges.set(`${from}|${edge.kind}|${edge.toId}`, edge);
  };
  for (const value of analysis.imports)
    add({
      from: 'file',
      toType: 'external',
      toId: rawImportId(value.spec, value.system, value.kind),
      kind: 'imports',
      confidence: 0,
      resolution: 'fuzzy',
    });
  for (const ref of analysis.refs)
    add({
      from: ref.from === null ? 'file' : { symbol: ref.from },
      toType: 'external',
      toId: `${RAW_REF}${ref.receiver === null ? '' : `${ref.receiver}.`}${ref.name}`,
      kind: ref.kind,
      confidence: 0,
      resolution: 'fuzzy',
    });
  return {
    analyzer: analysis.analyzer,
    chunks: analysis.chunks.map((chunk) => ({
      startLine: chunk.startLine,
      endLine: chunk.endLine,
      text: chunk.text,
      headingPath: chunk.headingPath,
      symbol: chunk.symbol,
      symbolNames: [
        ...new Set(
          analysis.symbols
            .filter((symbol) => symbol.startLine >= chunk.startLine && symbol.startLine <= chunk.endLine)
            .map((symbol) => symbol.name),
        ),
      ],
    })),
    symbols: analysis.symbols.map((symbol) => ({
      name: symbol.name,
      qualifiedName: symbol.qualifiedName,
      kind: symbol.kind,
      signature: symbol.signature,
      doc: symbol.doc,
      startLine: symbol.startLine,
      endLine: symbol.endLine,
      exported: symbol.exported,
    })),
    edges: [...edges.values()],
    imports: [...new Set(analysis.imports.map((value) => value.spec))].slice(0, HEADER_IMPORTS),
    fallback: analysis.fallback,
  };
}

/** Code files of a known language (code, tests, config such as CSS; generated code keeps its names findable). */
export const codeAnalyzer: Analyzer = {
  id: 'code',
  accepts: ({ path, kind }) =>
    (kind === 'code' || kind === 'test' || kind === 'config' || kind === 'generated') && languageOf(path) !== null,
  async analyze(input: AnalyzerInput): Promise<Analysis> {
    const analysis = await analyzeCode(input.path, input.text);
    if (analysis === null) throw new Error(`not a code file: ${input.path}`);
    return toRegistryAnalysis(analysis);
  },
};
