/**
 * A reply's markdown render, as the Code transcript reads it: while the reply streams, the row re-renders at most
 * every STREAM_PAINT_MS (the worker publishes a patch per delta, up to one a frame, and each patch re-laid out the
 * whole transcript); the final render and everything after it arrive at once.
 */
import { useCallback, useSyncExternalStore } from 'react';
import type { RenderedMessage, RenderStore } from '../markdown/index.ts';

/** How often a streaming reply's text is painted: three times a second still reads as live. */
export const STREAM_PAINT_MS = 333;

export function useReplyRender(store: RenderStore, key: string): RenderedMessage | undefined {
  const subscribe = useCallback(
    (listener: () => void) => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const off = store.subscribe(key, () => {
        if (store.get(key)?.streaming !== true) {
          clearTimeout(timer);
          timer = undefined;
          listener();
          return;
        }
        timer ??= setTimeout(() => {
          timer = undefined;
          listener();
        }, STREAM_PAINT_MS);
      });
      return () => {
        clearTimeout(timer);
        off();
      };
    },
    [store, key],
  );
  return useSyncExternalStore(subscribe, () => store.get(key));
}
