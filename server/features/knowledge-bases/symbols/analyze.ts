/**
 * The code analyzer lane B adds to the index's analyzer registry (lane A's index/analyzers.ts, design § 4.4):
 * tree-sitter where a grammar ships (./treesitter.ts), the regex fallback otherwise or when the parser declines
 * (./regex-fallback.ts). A file of no known code language answers null, and the registry's prose or line analyzers
 * take it.
 */
import { languageOf } from './languages.ts';
import { analyzeWithRegex } from './regex-fallback.ts';
import { analyzeWithTreeSitter } from './treesitter.ts';
import type { FileAnalysis } from './types.ts';

export const CODE_ANALYZER_ID = 'tree-sitter';

/** The analysis of one file, or null when it is not code this analyzer reads. */
export async function analyzeCode(
  path: string,
  text: string,
  options: { readonly parseMs?: number } = {},
): Promise<FileAnalysis | null> {
  const language = languageOf(path);
  if (language === null) return null;
  return (await analyzeWithTreeSitter(path, text, language, options)) ?? analyzeWithRegex(text, language);
}
