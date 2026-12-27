/**
 * Which of the shell's keyboard overlays is open: the command palette, the keyboard-shortcuts help, or neither (one
 * at a time: opening one closes the other). A tiny external store, so the shortcut handlers, the search controls in
 * the rail and the header, and the palette's own actions all open the same overlay.
 */
import { useSyncExternalStore } from 'react';

export type ShellOverlay = 'palette' | 'shortcuts';

let current: ShellOverlay | null = null;
const listeners = new Set<() => void>();

export function openOverlay(overlay: ShellOverlay | null): void {
  if (overlay === current) return;
  current = overlay;
  for (const listener of [...listeners]) listener();
}

export function closeOverlay(overlay: ShellOverlay): void {
  if (current === overlay) openOverlay(null);
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

const snapshot = (): ShellOverlay | null => current;

/** The open overlay (re-renders when it changes). */
export function useShellOverlay(): ShellOverlay | null {
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}
