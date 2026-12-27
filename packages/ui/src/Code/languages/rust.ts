/** Rust for CodeEditor and DiffView: its own lazy chunk, loaded by the language registry (../languages.ts). */
import type { Extension } from '@codemirror/state';
import { rust } from '@codemirror/lang-rust';

export function languageSupport(): Extension {
  return rust();
}
