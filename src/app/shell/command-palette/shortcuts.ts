/**
 * The shell's own keyboard shortcuts (capability `commandPalette`), registered in the app-wide registry:
 *  - the command palette: Mod+K, anywhere (also in text fields: it is the way out to everything else);
 *  - the keyboard-shortcuts help: "?" while focus is not in a text field (where "?" is just a character).
 *    (Mod+/ is the chat's "go to the message field": src/features/chat/shortcuts.ts.)
 */
import type { ShortcutBindings } from '../../../lib/keyboard.ts';

export const SHELL_SHORTCUT_IDS = {
  palette: 'shell.commandPalette',
  help: 'shell.shortcutsHelp',
} as const;

export const SHELL_SHORTCUT_BINDINGS = {
  palette: { default: 'Mod+K' },
  help: { default: '?' },
} as const satisfies Readonly<Record<keyof typeof SHELL_SHORTCUT_IDS, ShortcutBindings>>;

const EDITABLE =
  'input:not([type="checkbox"], [type="radio"], [type="range"], [type="button"]), textarea, select, ' +
  '[contenteditable]:not([contenteditable="false"])';

/** Whether focus is somewhere that takes typed characters (where a bare "?" must type, not act). */
export function isTyping(doc: Document = document): boolean {
  const active = doc.activeElement;
  return active instanceof Element && active.closest(EDITABLE) !== null;
}
