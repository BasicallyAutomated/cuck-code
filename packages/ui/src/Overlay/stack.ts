/**
 * The overlay stack: every open Popout, torn-off panel and Modal, in the order they opened. It answers "which
 * overlay is on top?" (a torn-off panel's Escape closes it only when it is the top one; a nested popout's Escape
 * closes only itself) and stamps `data-overlay-depth` on each popup, so nested overlays are testable and
 * debuggable. Layering itself is CSS: each kind sits on its z token in its own stylesheet (popouts on --cc-z-popover,
 * modals on --cc-z-overlay, pinned panels on --cc-z-drawer), and within a layer the later portal paints on top, so the stack
 * never writes a z-index.
 *
 * Blocking modals go through the queue next door (./blocking-queue.ts): only one shows at a time.
 */
import { useEffect, useId, useSyncExternalStore } from 'react';

export type OverlayKind = 'popout' | 'panel' | 'modal';

export interface OverlayStackEntry {
  readonly id: number;
  readonly kind: OverlayKind;
  /** The component that put it there (useOverlayEntry), to find its depth. */
  readonly owner: string;
}

let entries: readonly OverlayStackEntry[] = [];
let nextId = 1;
const listeners = new Set<() => void>();

function notify(): void {
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Puts an overlay on the stack; the returned function takes it off (idempotent). */
export function pushOverlay(kind: OverlayKind, owner = ''): { readonly id: number; readonly pop: () => void } {
  const entry = { id: nextId++, kind, owner };
  entries = [...entries, entry];
  notify();
  return {
    id: entry.id,
    pop: () => {
      if (!entries.includes(entry)) return;
      entries = entries.filter((item) => item !== entry);
      notify();
    },
  };
}

/** The open overlays, bottom first. */
export const getOverlayStack = (): readonly OverlayStackEntry[] => entries;

/** Whether the overlay with this id is the top one. */
export const isTopOverlay = (id: number): boolean => entries.at(-1)?.id === id;

/**
 * Registers an overlay while `open`; returns its id and its depth (1 = the first overlay open), for
 * `data-overlay-depth`. Both 0 while closed.
 */
export function useOverlayEntry(open: boolean, kind: OverlayKind): { readonly id: number; readonly depth: number } {
  const owner = useId();
  useEffect(() => {
    if (!open) return undefined;
    return pushOverlay(kind, owner).pop;
  }, [open, kind, owner]);
  const id = useSyncExternalStore(
    subscribe,
    () => entries.find((entry) => entry.owner === owner)?.id ?? 0,
    () => 0,
  );
  const depth = useSyncExternalStore(
    subscribe,
    () => entries.findIndex((entry) => entry.owner === owner) + 1,
    () => 0,
  );
  return { id, depth };
}
