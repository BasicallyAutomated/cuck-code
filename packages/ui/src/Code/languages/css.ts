/** CSS for CodeEditor and DiffView: its own lazy chunk, loaded by the language registry (../languages.ts). */
import type { Extension } from '@codemirror/state';
import { css } from '@codemirror/lang-css';

export function languageSupport(): Extension {
  return css();
}
