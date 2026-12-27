/**
 * Shell state: which sidebar is registered, whether the expanded column is shown (persisted per device)
 * and whether the medium/compact drawer is open — plus the element moves that implement the ShellSidebar
 * slot and focus rescue when sidebar content disappears under the user's focus.
 */
import { useCallback, useMemo, useRef, useState } from 'react';
import { STORAGE_KEYS } from '../../../config/storage-keys.ts';
import type { CopyText } from '../../copy/index.ts';
import type { LayoutClass } from '../../lib/layout.ts';
import { readVersioned, writeVersioned } from '../../lib/storage.ts';
import { asSafeStorage, type PlatformStorage } from '../../platform/index.ts';
import { isFocusLost } from './focus.ts';
import type { ShellSlots, ShellState } from './shell-context.ts';
import styles from './shell.module.css';

const SIDEBAR_STORAGE_VERSION = 1;

interface SidebarPreference {
  /** The expanded-layout column is shown. */
  readonly open: boolean;
}

const isSidebarPreference = (value: unknown): value is SidebarPreference =>
  typeof value === 'object' && value !== null && 'open' in value && typeof value.open === 'boolean';

function readColumnOpen(storage: PlatformStorage): boolean {
  return readVersioned(STORAGE_KEYS.sidebar, {
    version: SIDEBAR_STORAGE_VERSION,
    validate: isSidebarPreference,
    fallback: { open: true },
    storage: asSafeStorage(storage),
  }).open;
}

function createSidebarHost(): HTMLElement {
  const host = document.createElement('div');
  host.className = styles['sidebar-host'] ?? '';
  return host;
}

interface SidebarEntry {
  readonly id: number;
  readonly label: CopyText;
}

type AttachRef = (container: HTMLElement | null) => (() => void) | undefined;

export interface ShellControllerOptions {
  readonly layout: LayoutClass;
  readonly storage: PlatformStorage;
  /** Where focus goes when sidebar content vanishes under it and no better target exists (the page h1). */
  readonly onFocusLost: () => void;
}

export interface ShellController {
  readonly state: ShellState;
  readonly slots: ShellSlots;
  /** The drawer is open (only ever true on medium/compact, with a registered sidebar). */
  readonly drawerOpen: boolean;
  readonly onDrawerOpenChange: (open: boolean) => void;
  /** Ref callbacks for the two places the sidebar host can live. */
  readonly attachColumn: AttachRef;
  readonly attachDrawer: AttachRef;
}

export function useShellController({ layout, storage, onFocusLost }: ShellControllerOptions): ShellController {
  const [entries, setEntries] = useState<readonly SidebarEntry[]>([]);
  const [host] = useState(createSidebarHost);
  const [columnOpen, setColumnOpen] = useState(() => readColumnOpen(storage));
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerLayout, setDrawerLayout] = useState(layout);
  const nextId = useRef(0);
  /** The element focused when the drawer opened (its trigger): where focus returns if it gets lost. */
  const returnFocus = useRef<HTMLElement | null>(null);
  /**
   * The drawer trigger in the page's current header. A page may remount its header while the drawer is open
   * (chat renders a new view for the conversation chosen in it), which detaches `returnFocus`: focus then
   * returns to this one, its replacement.
   */
  const drawerTrigger = useRef<HTMLElement | null>(null);

  const sidebar = entries.at(-1) ?? null;

  // A drawer belongs to the layout and the page it was opened on: crossing a breakpoint (the expanded
  // column takes over) or leaving the page closes it. Adjusted during render, so no frame shows it stale.
  if (drawerLayout !== layout) {
    setDrawerLayout(layout);
    if (drawerOpen) setDrawerOpen(false);
  }
  if (drawerOpen && sidebar === null) setDrawerOpen(false);

  const registerSidebar = useCallback((label: CopyText) => {
    nextId.current += 1;
    const id = nextId.current;
    setEntries((list) => [...list, { id, label }]);
    return () => {
      setEntries((list) => list.filter((entry) => entry.id !== id));
    };
  }, []);

  const setColumn = useCallback(
    (open: boolean) => {
      setColumnOpen(open);
      writeVersioned(STORAGE_KEYS.sidebar, SIDEBAR_STORAGE_VERSION, { open }, asSafeStorage(storage));
    },
    [storage],
  );

  const openSidebar = useCallback(() => {
    if (layout === 'expanded') {
      setColumn(true);
      return;
    }
    const active = document.activeElement;
    returnFocus.current = active instanceof HTMLElement ? active : null;
    setDrawerOpen(true);
  }, [layout, setColumn]);

  const closeSidebar = useCallback(() => {
    if (layout === 'expanded') setColumn(false);
    else setDrawerOpen(false);
  }, [layout, setColumn]);

  const registerDrawerTrigger = useCallback((element: HTMLElement | null) => {
    if (element === null) return undefined;
    drawerTrigger.current = element;
    return () => {
      // A replacement may have registered already: only the element still registered is cleared.
      if (drawerTrigger.current === element) drawerTrigger.current = null;
    };
  }, []);

  /** Where focus belongs once the drawer is gone: the element that opened it, else the current trigger. */
  const drawerReturnTarget = useCallback((): HTMLElement | null => {
    const opener = returnFocus.current;
    if (opener?.isConnected) return opener;
    const trigger = drawerTrigger.current;
    return trigger?.isConnected ? trigger : null;
  }, []);

  const sidebarOpen = layout === 'expanded' ? columnOpen : drawerOpen;

  const toggleSidebar = useCallback(() => {
    if (sidebarOpen) closeSidebar();
    else openSidebar();
  }, [sidebarOpen, openSidebar, closeSidebar]);

  const onDrawerOpenChange = useCallback(
    (open: boolean) => {
      if (open) openSidebar();
      else setDrawerOpen(false);
    },
    [openSidebar],
  );

  /**
   * Moves the host into a container and back out on unmount, then rescues focus that was lost with it: on the
   * next frame — after the dialog library has had its chance to restore it — to `preferred`, else to the page
   * heading.
   *
   * The column is checked only if the host held focus when it was taken out (hiding it never moves focus the
   * user put elsewhere). The drawer is modal, so focus was in it until it closed; it is always checked, because
   * by the time the drawer unmounts focus may already have left the host for nowhere — the dialog returns it
   * to the element the drawer was opened from, and when the page remounted that element meanwhile, focus ends
   * on <body>.
   */
  const attachTo = useCallback(
    (container: HTMLElement | null, preferred: () => HTMLElement | null, modal: boolean) => {
      if (!container) return undefined;
      container.append(host);
      return () => {
        const hadFocus = host.contains(document.activeElement);
        if (host.parentNode === container) host.remove();
        if (!hadFocus && !modal) return;
        requestAnimationFrame(() => {
          if (!isFocusLost()) return;
          const target = preferred();
          if (target?.isConnected) target.focus();
          else onFocusLost();
        });
      };
    },
    [host, onFocusLost],
  );

  const attachColumn = useCallback<AttachRef>((container) => attachTo(container, () => null, false), [attachTo]);
  const attachDrawer = useCallback<AttachRef>(
    (container) => attachTo(container, drawerReturnTarget, true),
    [attachTo, drawerReturnTarget],
  );

  const slots = useMemo<ShellSlots>(() => ({ sidebarHost: host, registerSidebar }), [host, registerSidebar]);
  const state = useMemo<ShellState>(
    () => ({
      layout,
      sidebarOpen: sidebar !== null && sidebarOpen,
      openSidebar,
      closeSidebar,
      toggleSidebar,
      sidebarLabel: sidebar?.label ?? null,
      registerDrawerTrigger,
    }),
    [layout, sidebar, sidebarOpen, openSidebar, closeSidebar, toggleSidebar, registerDrawerTrigger],
  );

  return {
    state,
    slots,
    drawerOpen: drawerOpen && sidebar !== null && layout !== 'expanded',
    onDrawerOpenChange,
    attachColumn,
    attachDrawer,
  };
}
