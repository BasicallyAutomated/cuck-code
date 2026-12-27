/**
 * Shell contexts. Two of them, so pages that only register content never re-render on shell state changes:
 *  - ShellSlotsContext (stable for the shell's lifetime): the sidebar host element + registration;
 *  - ShellStateContext (changes with layout / sidebar visibility): what ShellHeader and useShellLayout read.
 */
import { createContext, use, useMemo } from 'react';
import type { CopyText } from '../../copy/index.ts';
import { useLayoutClass, type LayoutClass } from './layout.ts';

/** Public: what any page can know about and do with the shell (frozen; the chat slice depends on it). */
export interface ShellLayoutState {
  readonly layout: LayoutClass;
  /** Expanded: the sidebar column is shown. Medium/compact: the sidebar drawer is open. */
  readonly sidebarOpen: boolean;
  readonly openSidebar: () => void;
  readonly closeSidebar: () => void;
}

/** Internal: the public state plus what the shell's own header needs. */
export interface ShellState extends ShellLayoutState {
  /** Accessible name of the registered sidebar, or null when the current page has none. */
  readonly sidebarLabel: CopyText | null;
  readonly toggleSidebar: () => void;
  /**
   * Ref for the header's drawer trigger (stable). The shell returns focus there when the drawer closes after
   * the page remounted its header, so the element the drawer was opened from is gone.
   */
  readonly registerDrawerTrigger: (element: HTMLElement | null) => (() => void) | undefined;
}

export interface ShellSlots {
  /**
   * The one element ShellSidebar content is portalled into. The shell moves this element between the
   * expanded column and the drawer, so the content is never remounted (scroll position, focus memory and
   * component state survive layout changes and drawer toggles).
   */
  readonly sidebarHost: HTMLElement;
  /** Registers a sidebar for the current page; returns the unregister function. */
  readonly registerSidebar: (label: CopyText) => () => void;
}

export const ShellStateContext = createContext<ShellState | null>(null);
export const ShellSlotsContext = createContext<ShellSlots | null>(null);

const noop = (): void => undefined;

/**
 * Layout and sidebar control for pages. Outside an AppShell (isolated component tests, the gallery) it still
 * reports the live layout class, with no sidebar to open.
 */
export function useShellLayout(): ShellLayoutState {
  const state = use(ShellStateContext);
  const layout = useLayoutClass();
  const standalone = useMemo<ShellLayoutState>(
    () => ({ layout, sidebarOpen: false, openSidebar: noop, closeSidebar: noop }),
    [layout],
  );
  return state ?? standalone;
}
