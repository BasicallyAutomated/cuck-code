/** JSON for CodeEditor and DiffView: its own lazy chunk, loaded by the language registry (../languages.ts). */
import type { Extension } from '@codemirror/state';
import { json } from '@codemirror/lang-json';

export function languageSupport(): Extension {
  return json();
}
