/**
 * What reading one file yields (./treesitter.ts, ./regex-fallback.ts): its symbols, the imports and references it
 * makes (unresolved: ./resolve.ts turns them into edges once the whole file list is known), and its chunks cut at
 * symbol boundaries (cAST). Lines are 1-based and inclusive.
 */
import type { SymbolKind } from '../../../../src/api/contract/knowledge-index.ts';
import type { CodeLanguage } from './languages.ts';

export interface ExtractedSymbol {
  readonly name: string;
  /** The scope chain joined by `.` (`CostTrackingService.stampCosts`). */
  readonly qualifiedName: string;
  readonly kind: SymbolKind;
  /** The declaration up to its body, at most SIGNATURE_CHARS. */
  readonly signature: string | null;
  /** The leading doc comment or docstring, at most DOC_CHARS. */
  readonly doc: string | null;
  readonly startLine: number;
  readonly endLine: number;
  readonly exported: boolean;
  /** The index of the enclosing symbol in the same list (a method's class), or null at the top. */
  readonly parent: number | null;
}

export type ImportKind = 'import' | 'include' | 'use' | 'mod' | 'require';

export interface ExtractedImport {
  /** As written: `./b`, `@autohub/shared`, `crate::a::b`, `sampleshop/media_clock.h`, `a.b.c`. */
  readonly spec: string;
  readonly kind: ImportKind;
  /** The names it brings in (`stampCosts`, `default`), when the syntax names them. */
  readonly names: readonly string[];
  /** `#include <x>` (a system header) rather than `#include "x"`. */
  readonly system: boolean;
  readonly line: number;
}

export type RefKind = 'calls' | 'references' | 'extends' | 'implements';

export interface ExtractedRef {
  /** The innermost symbol the reference sits in (index into `symbols`), or null at file level. */
  readonly from: number | null;
  /** The name referred to: the last segment (`m` of `foo.m()`). */
  readonly name: string;
  /** What it was called on, when written (`foo` of `foo.m()`; `Bar` of `Bar::m()`), else null. */
  readonly receiver: string | null;
  readonly kind: RefKind;
  readonly line: number;
}

export interface AnalyzedChunk {
  readonly startLine: number;
  readonly endLine: number;
  /** The file's text for these lines (display_text). */
  readonly text: string;
  /** The scope chain of the chunk (`CostTrackingService`), or null at the top. */
  readonly headingPath: string | null;
  /** The symbol the chunk is about (index into `symbols`), or null when it holds several or none. */
  readonly symbol: number | null;
}

export interface FileAnalysis {
  readonly language: CodeLanguage;
  /** `tree-sitter:<language>` or `regex:<language>`. */
  readonly analyzer: string;
  /** The tree-sitter parse was not available, too slow or too big: definitions and imports only. */
  readonly fallback: boolean;
  readonly symbols: readonly ExtractedSymbol[];
  readonly imports: readonly ExtractedImport[];
  readonly refs: readonly ExtractedRef[];
  readonly chunks: readonly AnalyzedChunk[];
}

export const SIGNATURE_CHARS = 300;
export const DOC_CHARS = 600;
/** A chunk holds about this many non-whitespace characters (the design's ~1,500, Sweep and LlamaIndex's measure). */
export const CHUNK_CHARS = 1_500;
