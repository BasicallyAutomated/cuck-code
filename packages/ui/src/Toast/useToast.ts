import type { ToastSpec } from '../types.ts';
import { closeToast, showToast } from './manager.ts';

interface ToastApi {
  /** Queues a toast; returns its id (for `close`). */
  readonly show: (toast: ToastSpec) => string;
  /** Closes one toast now (an undo-send toast once the user undid it elsewhere). */
  readonly close: (id: string) => void;
}

const api: ToastApi = { show: showToast, close: closeToast };

/** Raise a toast from a component (stable identity; the region renders in UiProvider). */
export function useToast(): ToastApi {
  return api;
}
