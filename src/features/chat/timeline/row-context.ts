/**
 * What a messenger row needs from the timeline (or the thread panel), as ONE stable context value (created once per mounted
 * timeline; its callbacks read the latest state through refs). Rows are memoized with primitive props; a
 * context value that never changes keeps them from re-rendering when anything else in the timeline does.
 */
import { createContext, use, useCallback, useSyncExternalStore } from 'react';
import type { CallMedia } from '../../../api/contract/index.ts';
import type { RenderedMessage, RenderStore, RowKey } from '../../../app/markdown/index.ts';
import type { RenderGate } from './render-gate.ts';

/** What a messenger row does (messenger mode); each action names its message by its slot. */
export interface MessengerRowActions {
  readonly react: (slot: RowKey, emoji: string, reacted: boolean) => void;
  readonly reply: (slot: RowKey) => void;
  readonly openThread: (slot: RowKey) => void;
  readonly edit: (slot: RowKey) => void;
  readonly remove: (slot: RowKey) => void;
  /** Sends a failed post again. */
  readonly retrySend: (slot: RowKey) => void;
  /** Shows the message with this id (a quote's original). */
  readonly jumpTo: (messageId: string) => void;
  /** Calls the conversation (a call log's Call back; `media.calls`). */
  readonly call?: (media: CallMedia) => void;
}

export interface RowServices {
  readonly store: RenderStore;
  readonly gate: RenderGate;
  /** A mounted row found no render (evicted from the cache): render it now. */
  readonly ensureRendered: (slot: RowKey) => void;
  /** Messenger rows' actions. */
  readonly messenger: MessengerRowActions;
}

export const RowServicesContext = createContext<RowServices | null>(null);

export function useRowServices(): RowServices {
  const services = use(RowServicesContext);
  if (!services) throw new Error('messenger rows render inside ChatTimeline or the thread panel');
  return services;
}

/**
 * A row's rendered markdown: the ONLY subscription a message row has (the markdown RenderStore, per key, through the
 * render gate).
 */
export function useRenderedMessage(services: RowServices, renderKey: RowKey): RenderedMessage | undefined {
  const { store, gate } = services;
  const subscribe = useCallback(
    (listener: () => void) => {
      const offStore = store.subscribe(renderKey, listener);
      const offGate = gate.subscribe(listener);
      return () => {
        offStore();
        offGate();
      };
    },
    [store, gate, renderKey],
  );
  return useSyncExternalStore(subscribe, () => gate.read(store, renderKey));
}
