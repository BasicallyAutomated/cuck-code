/**
 * useAppHistory — undo and redo over an app document: every `set` is one step (the newest HISTORY_LIMIT are kept),
 * `undo` / `redo` walk them, a `set` after an undo drops the steps that were undone, and `reset` starts over (after a
 * save or a reload). The builder is controlled through it, so the caller holds the document it saves.
 */
import { useCallback, useMemo, useReducer } from 'react';
import type { AppDocument } from '../../contract/app-contract.generated.ts';
import type { AppHistory } from '../../types.ts';

/** Steps back that are kept. */
export const HISTORY_LIMIT = 100;

interface State {
  readonly past: readonly AppDocument[];
  readonly present: AppDocument;
  readonly future: readonly AppDocument[];
}

type Action =
  | { readonly kind: 'set'; readonly document: AppDocument }
  | { readonly kind: 'undo' }
  | { readonly kind: 'redo' }
  | { readonly kind: 'reset'; readonly document: AppDocument };

export function historyReducer(state: State, action: Action): State {
  switch (action.kind) {
    case 'set':
      if (action.document === state.present) return state;
      return { past: [...state.past, state.present].slice(-HISTORY_LIMIT), present: action.document, future: [] };
    case 'undo': {
      const previous = state.past.at(-1);
      if (previous === undefined) return state;
      return { past: state.past.slice(0, -1), present: previous, future: [state.present, ...state.future] };
    }
    case 'redo': {
      const [next, ...rest] = state.future;
      if (next === undefined) return state;
      return { past: [...state.past, state.present], present: next, future: rest };
    }
    case 'reset':
      return { past: [], present: action.document, future: [] };
  }
}

export function useAppHistory(initial: AppDocument): AppHistory {
  const [state, dispatch] = useReducer(historyReducer, initial, (document) => ({
    past: [],
    present: document,
    future: [],
  }));
  const set = useCallback((document: AppDocument) => {
    dispatch({ kind: 'set', document });
  }, []);
  const undo = useCallback(() => {
    dispatch({ kind: 'undo' });
  }, []);
  const redo = useCallback(() => {
    dispatch({ kind: 'redo' });
  }, []);
  const reset = useCallback((document: AppDocument) => {
    dispatch({ kind: 'reset', document });
  }, []);
  return useMemo(
    () => ({
      document: state.present,
      set,
      undo,
      redo,
      reset,
      canUndo: state.past.length > 0,
      canRedo: state.future.length > 0,
    }),
    [state, set, undo, redo, reset],
  );
}
