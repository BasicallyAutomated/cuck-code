/**
 * The Compare view's runs (capability `lab.compare`): one prompt sent to two or three models at once. Each column is
 * a temporary conversation (`createConversation({ temporary: true })`: never listed in the history, never used for
 * memory) and an ordinary reply stream (`sendMessage` with the column's `modelId`). Deltas render through the app's
 * markdown client exactly as the chat's do: the column opens its render document (`openStream`) before sending, the
 * column body subscribes to it (CompareView), and the outcome ends it with the authoritative text. Every render
 * document of a comparison shares one scope, evicted on Reset and when the view unmounts; leaving also stops what
 * still streams. One announcement when every column has settled, never streamed text.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ApiErrorBody, Id, MessageUsage, StreamHandle, StreamOutcome } from '../../api/contract/index.ts';
import { isStopOutcome } from '../../api/index.ts';
import { useServices } from '../../app/services.ts';
import { toApiErrorBody } from '../../app/shell/index.ts';
import { t } from '../../copy/index.ts';
import { uuidv7 } from '../../lib/uuid.ts';
import { useAnnounce } from '@cuckcode/ui';

export type CompareStatus = 'starting' | 'streaming' | 'done' | 'stopped' | 'error';

/** One model's column. */
export interface CompareColumn {
  /** Also the column's render document (the reply's client id). */
  readonly docId: string;
  readonly modelId: Id;
  /** Data: the model's name. */
  readonly modelName: string;
  readonly status: CompareStatus;
  readonly error: ApiErrorBody | null;
  readonly usage: MessageUsage | null;
  /** From the send to the outcome, once settled. */
  readonly elapsedMs: number | null;
  /** The reply produced no text (stopped or failed before it answered). */
  readonly blank: boolean;
}

export interface CompareModel {
  readonly id: Id;
  readonly name: string;
}

export interface CompareRun {
  readonly columns: readonly CompareColumn[];
  /** The render documents' eviction scope (null before the first comparison). */
  readonly scope: string | null;
  readonly running: boolean;
  readonly start: (prompt: string, models: readonly CompareModel[]) => void;
  readonly stop: (docId: string) => void;
  readonly stopAll: () => void;
  readonly reset: () => void;
}

/** A conversation title from the prompt (its first line, shortened). */
const titleOf = (prompt: string): string => {
  const line = prompt.trim().split('\n')[0] ?? '';
  return line.length > 60 ? `${line.slice(0, 59)}…` : line;
};

const settled = (status: CompareStatus): boolean => status === 'done' || status === 'stopped' || status === 'error';

export function useCompare(): CompareRun {
  const { api, markdown } = useServices();
  const announce = useAnnounce();
  const [columns, setColumns] = useState<readonly CompareColumn[]>([]);
  const [scope, setScope] = useState<string | null>(null);
  const handles = useRef(new Map<string, StreamHandle>());
  /** Set when a stop lands while the column's conversation is still being created. */
  const stopped = useRef(new Set<string>());
  /** The comparison in flight: an outcome of an older one (after Reset) is ignored. */
  const generation = useRef(0);
  const announced = useRef(false);

  const update = useCallback((docId: string, change: Partial<CompareColumn>) => {
    setColumns((current) => current.map((column) => (column.docId === docId ? { ...column, ...change } : column)));
  }, []);

  const finish = useCallback(
    (docId: string, outcome: StreamOutcome, startedAt: number, conversationScope: string) => {
      handles.current.delete(docId);
      const elapsedMs = Math.max(0, performance.now() - startedAt);
      if (outcome.kind === 'completed') {
        void markdown
          .renderMessages([{ key: docId, content: outcome.message.content, conversationId: conversationScope }])
          .catch(() => undefined);
        update(docId, {
          status: 'done',
          usage: outcome.message.usage ?? null,
          elapsedMs,
          blank: outcome.message.content.trim() === '',
        });
        return;
      }
      if (outcome.kind === 'stopped') {
        markdown.closeStream?.(docId, outcome.message.content);
        update(docId, { status: 'stopped', elapsedMs, blank: outcome.message.content.trim() === '' });
        return;
      }
      if (isStopOutcome(outcome)) {
        markdown.closeStream?.(docId, '');
        update(docId, { status: 'stopped', elapsedMs, blank: true });
        return;
      }
      // Failed: keep what arrived.
      if (outcome.partial === null) markdown.closeStream?.(docId, '');
      else markdown.closeStream?.(docId);
      update(docId, {
        status: 'error',
        error: outcome.error,
        elapsedMs,
        blank: outcome.partial === null || markdown.textOf(docId).trim() === '',
      });
    },
    [markdown, update],
  );

  const start = useCallback(
    (prompt: string, models: readonly CompareModel[]) => {
      generation.current += 1;
      const run = generation.current;
      const nextScope = `lab-compare:${uuidv7()}`;
      announced.current = false;
      stopped.current.clear();
      const fresh = models.map((model): CompareColumn => ({
        docId: uuidv7(),
        modelId: model.id,
        modelName: model.name,
        status: 'starting',
        error: null,
        usage: null,
        elapsedMs: null,
        blank: false,
      }));
      setScope(nextScope);
      setColumns(fresh);
      for (const column of fresh) {
        const startedAt = performance.now();
        void (async () => {
          try {
            const conversation = await api.createConversation({
              kind: 'assistant',
              temporary: true,
              title: titleOf(prompt),
            });
            if (run !== generation.current) return;
            if (stopped.current.has(column.docId)) {
              update(column.docId, { status: 'stopped', blank: true, elapsedMs: 0 });
              return;
            }
            markdown.openStream(column.docId, nextScope);
            const handle = api.sendMessage(
              conversation.id,
              {
                clientMessageId: uuidv7(),
                assistantClientMessageId: column.docId,
                content: prompt,
                modelId: column.modelId,
              },
              {
                onEvent: (event) => {
                  if (run === generation.current && event.type === 'message.created') {
                    update(column.docId, { status: 'streaming' });
                  }
                },
              },
            );
            handles.current.set(column.docId, handle);
            const outcome = await handle.done;
            if (run === generation.current) finish(column.docId, outcome, startedAt, nextScope);
          } catch (error) {
            if (run !== generation.current) return;
            update(column.docId, { status: 'error', error: toApiErrorBody(error), blank: true, elapsedMs: 0 });
          }
        })();
      }
    },
    [api, finish, markdown, update],
  );

  const stop = useCallback((docId: string) => {
    stopped.current.add(docId);
    handles.current.get(docId)?.cancel();
  }, []);

  const stopAll = useCallback(() => {
    setColumns((current) => {
      for (const column of current) if (!settled(column.status)) stopped.current.add(column.docId);
      return current;
    });
    for (const handle of handles.current.values()) handle.cancel();
  }, []);

  const reset = useCallback(() => {
    generation.current += 1;
    for (const handle of handles.current.values()) handle.cancel();
    handles.current.clear();
    // The scope effect below evicts the renders once the scope is gone.
    setColumns([]);
    setScope(null);
  }, []);

  // Leaving the view stops what still streams and drops the renders.
  useEffect(() => {
    const live = handles.current;
    return () => {
      generation.current += 1;
      for (const handle of live.values()) handle.cancel();
      live.clear();
    };
  }, []);
  useEffect(
    () => () => {
      if (scope !== null) markdown.evictConversation(scope);
    },
    [markdown, scope],
  );

  const running = columns.some((column) => !settled(column.status));
  const complete = columns.length > 0 && !running;
  useEffect(() => {
    if (!complete || announced.current) return;
    announced.current = true;
    announce(t('lab.compare.finished'));
  }, [complete, announce]);

  return { columns, scope, running, start, stop, stopAll, reset };
}
