/** TypeScript with JSX for CodeEditor and DiffView: its own lazy chunk, loaded by the language registry (../languages.ts). */
import type { Extension } from '@codemirror/state';
import { javascript } from '@codemirror/lang-javascript';

export function languageSupport(): Extension {
  return javascript({ typescript: true, jsx: true });
}
