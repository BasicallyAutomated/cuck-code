/** Markdown for CodeEditor and DiffView: its own lazy chunk, loaded by the language registry (../languages.ts). */
import type { Extension } from '@codemirror/state';
import { markdown } from '@codemirror/lang-markdown';

export function languageSupport(): Extension {
  return markdown();
}
