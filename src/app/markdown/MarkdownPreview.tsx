/**
 * MarkdownPreview — a markdown string rendered through the app's markdown pipeline (markdown.worker, the same as
 * chat): a document's preview, a canvas beside a conversation. Pass it as a DocumentEditor's `renderPreview`.
 *
 * The text is parsed off the main thread a moment after it stops changing (`debounceMs`; the first render is
 * immediate), and the last rendering stays on screen until the next one is ready, so typing never flashes an empty
 * preview. Renders are kept under `renderKey` in the shared RenderCache, grouped by `scope`, which is evicted when
 * the preview unmounts.
 */
import { useEffect, useRef, useSyncExternalStore } from 'react';
import type { MarkdownClient, RowKey } from './api.ts';
import { MarkdownImageContext, type MarkdownImageSource } from './context.ts';
import { MarkdownBlocks } from './MarkdownBlocks.tsx';

export interface MarkdownPreviewProps {
  readonly client: MarkdownClient;
  /** Unique per previewed thing (prefix it with its owner: `document:doc-1`). */
  readonly renderKey: RowKey;
  readonly markdown: string;
  /** Eviction group of this preview's renders (prefix it like `renderKey`). */
  readonly scope: string;
  /** Where "Load image" fetches from (the app's ApiClient); without it images stay placeholders. */
  readonly images?: MarkdownImageSource;
  /** Quiet time after the last change before the text is parsed again (default 150 ms). */
  readonly debounceMs?: number;
}

export const PREVIEW_DEBOUNCE_MS = 150;

export function MarkdownPreview({
  client,
  renderKey,
  markdown,
  scope,
  images,
  debounceMs = PREVIEW_DEBOUNCE_MS,
}: MarkdownPreviewProps) {
  const first = useRef(true);
  useEffect(() => {
    const render = (): void => {
      void client.renderMessages([{ key: renderKey, content: markdown, conversationId: scope }]).catch(() => undefined);
    };
    if (first.current) {
      first.current = false;
      render();
      return undefined;
    }
    const timer = setTimeout(render, debounceMs);
    return () => {
      clearTimeout(timer);
    };
  }, [client, renderKey, markdown, scope, debounceMs]);

  useEffect(
    () => () => {
      client.evictConversation(scope);
    },
    [client, scope],
  );

  const rendered = useSyncExternalStore(
    (listener) => client.store.subscribe(renderKey, listener),
    () => client.store.get(renderKey),
  );
  if (rendered === undefined) return null;
  return (
    <MarkdownImageContext value={images ?? null}>
      <MarkdownBlocks message={rendered} />
    </MarkdownImageContext>
  );
}
