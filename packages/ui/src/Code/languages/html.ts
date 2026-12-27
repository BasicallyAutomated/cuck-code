/** HTML (with its embedded CSS and JavaScript) for CodeEditor and DiffView: its own lazy chunk, loaded by the language registry (../languages.ts). */
import type { Extension } from '@codemirror/state';
import { html } from '@codemirror/lang-html';

export function languageSupport(): Extension {
  return html();
}
