/**
 * PopoutHandle — opens and closes a Popout from code: `const popout = usePopout()`, `<Popout handle={popout} …>`,
 * then `popout.open()` (at its trigger or its `anchor`), `popout.open(anchor)` (at an element, a box or a point:
 * a graph node, a selection, where the pointer is), `popout.close()`, `popout.toggle()`. `popout.isOpen` re-renders
 * the component that called `usePopout()`. The same methods are on `<Popout ref>` (the imperative handle).
 */
import { useState, useSyncExternalStore } from 'react';
import type { OverlayAnchor, PopoutHandle } from '../types.ts';

export type { PopoutHandle };

export interface PopoutHandleState {
  readonly open: boolean;
  readonly anchor: OverlayAnchor | undefined;
}

/** The handle's store side, which Popout reads (internal to packages/ui/src). */
export interface PopoutHandleStore extends PopoutHandle {
  readonly subscribe: (listener: () => void) => () => void;
  readonly getState: () => PopoutHandleState;
  readonly setOpen: (open: boolean) => void;
}

const CLOSED: PopoutHandleState = { open: false, anchor: undefined };

export function createPopoutHandle(): PopoutHandleStore {
  let state = CLOSED;
  const listeners = new Set<() => void>();
  const set = (next: PopoutHandleState): void => {
    state = next;
    for (const listener of listeners) listener();
  };
  return {
    open: (anchor) => {
      set({ open: true, anchor });
    },
    close: () => {
      if (state.open) set({ open: false, anchor: state.anchor });
    },
    toggle: (anchor) => {
      if (state.open) set({ open: false, anchor: state.anchor });
      else set({ open: true, anchor });
    },
    get isOpen() {
      return state.open;
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getState: () => state,
    setOpen: (open) => {
      if (open !== state.open) set({ open, anchor: state.anchor });
    },
  };
}

/** A handle for one Popout (stable for the component's life); re-renders the caller when it opens or closes. */
export function usePopout(): PopoutHandle {
  const [handle] = useState(createPopoutHandle);
  useSyncExternalStore(handle.subscribe, handle.getState, handle.getState);
  return handle;
}

export const isHandleStore = (handle: PopoutHandle): handle is PopoutHandleStore => 'getState' in handle;
