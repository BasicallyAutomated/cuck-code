/** Go for CodeEditor and DiffView: its own lazy chunk, loaded by the language registry (../languages.ts). */
import type { Extension } from '@codemirror/state';
import { go } from '@codemirror/lang-go';

export function languageSupport(): Extension {
  return go();
}
