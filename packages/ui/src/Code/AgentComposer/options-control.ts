/**
 * The composer's options menu, opened from the keyboard (one-chat step 6): AgentComposer owns whether its `options`
 * menu is open and on which sub-view, and hands that down here, so Ctrl/⌘ + . opens the menu and Ctrl/⌘ + Shift + M
 * opens it on the models, whichever menu the host put in `options`. The chat kit's ComposerMenu follows it whenever
 * its own `open`/`view` props are not given.
 */
import { createContext, useContext } from 'react';

export interface ComposerOptionsControl {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  /** The sub-view it opens on (`'model'`: the model list), null: the main view. */
  readonly view: string | null;
  readonly onViewChange: (view: string | null) => void;
}

export const ComposerOptionsControlContext = createContext<ComposerOptionsControl | null>(null);

/** The surrounding composer's control of its options menu, or null outside one. */
export const useComposerOptionsControl = (): ComposerOptionsControl | null => useContext(ComposerOptionsControlContext);

/** The options view Ctrl/⌘ + Shift + M opens: the model list. */
export const MODEL_VIEW = 'model';

/**
 * The view a key opens the options menu on: null (the main view) for Ctrl/⌘ + ., `MODEL_VIEW` for Ctrl/⌘ + Shift + M,
 * undefined for any other key.
 */
export function optionsShortcut(event: {
  readonly key: string;
  readonly code: string;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
  readonly shiftKey: boolean;
  readonly altKey: boolean;
}): string | null | undefined {
  if (!(event.ctrlKey || event.metaKey) || event.altKey) return undefined;
  if (!event.shiftKey && event.key === '.') return null;
  if (event.shiftKey && event.code === 'KeyM') return MODEL_VIEW;
  return undefined;
}
