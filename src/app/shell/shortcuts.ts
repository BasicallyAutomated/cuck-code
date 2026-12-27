/**
 * The app-wide keyboard shortcut registry (src/lib/keyboard.ts), created and attached once by the app root
 * for the current runtime (web | tauri) and OS. Features register their shortcuts here, with per-target
 * bindings, instead of adding their own global keydown listeners — one registry is what lets entries yield
 * to open popups and IME composition consistently.
 */
import { createContext, use } from 'react';
import type { ShortcutRegistry } from '../../lib/keyboard.ts';

export const ShortcutsContext = createContext<ShortcutRegistry | null>(null);

export function useShortcutRegistry(): ShortcutRegistry {
  const registry = use(ShortcutsContext);
  if (!registry) throw new Error('useShortcutRegistry() outside <ShortcutsContext>');
  return registry;
}
