/**
 * The entry's whole knowledge of the imperative modals: whether one has been asked for, and the host that draws them.
 * Whatever can ask (useConfirm: ../ConfirmDialog/store.ts; useModal: ./api.ts) registers ModalHost here as it asks,
 * so the host is always registered before the request reaches the store; the store
 * (./store.ts) raises `asked` on that request, and ModalHostGate (in UiProvider) then renders the host at once. The
 * host and the store stay out of the entry; nothing waits for a chunk.
 */
import { useSyncExternalStore, type ComponentType } from 'react';

let asked = false;
let host: ComponentType | null = null;
const listeners = new Set<() => void>();

/** The asking code calls this before each request (a call, not an import effect: tree-shaking keeps it). */
export function registerModalHost(component: ComponentType): void {
  host = component;
}

/** The first request was made (later calls do nothing). */
export function markModalAsked(): void {
  if (asked) return;
  asked = true;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

const read = (): boolean => asked;

/** The host to render, once a modal has been asked for (null before). */
export function useModalHost(): ComponentType | null {
  return useSyncExternalStore(subscribe, read, read) ? host : null;
}
