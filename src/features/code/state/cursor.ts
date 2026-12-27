/**
 * Where the editor's caret is, for the Code tab's panels (A2.30's "Who wrote it" follows it). The workspace view owns
 * the caret (`EditorGroup`'s `onCursor`) and provides it here; null: no file tab is active.
 */
import { createContext, use } from 'react';
import type { CodeCursor } from '@cuckcode/ui';

export const EditorCursorContext = createContext<CodeCursor | null>(null);

export const useEditorCursor = (): CodeCursor | null => use(EditorCursorContext);
