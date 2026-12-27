/** Python for CodeEditor and DiffView: its own lazy chunk, loaded by the language registry (../languages.ts). */
import type { Extension } from '@codemirror/state';
import { python } from '@codemirror/lang-python';

export function languageSupport(): Extension {
  return python();
}
