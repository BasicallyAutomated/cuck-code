/**
 * Uploads files into a container (a space's files, a knowledge base's documents): each goes through `api.upload`
 * (chunked, with progress, inside api.worker), then `attach` adds the finished attachment to the container and
 * answers the container's new state, which `onAttached` writes into the cache. Files in flight are listed with
 * their progress (as FileStatusList items) until attached; a failure stays with Remove. Each outcome is announced.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ApiErrorBody, Id } from '../../api/contract/index.ts';
import type { UploadHandle } from '../../api/index.ts';
import { useServices } from '../../app/services.ts';
import { toApiErrorBody } from '../../app/shell/index.ts';
import { useCopy } from '../../copy/index.ts';
import { useAnnounce, type FileStatusItem, type MenuItemSpec } from '@cuckcode/ui';
import { errorText } from './status.ts';

/** Largest file a space or knowledge base takes in the mock contract (the server enforces its own). */
export const UPLOAD_MAX_BYTES = 25_000_000;

interface Pending {
  readonly key: string;
  readonly file: File;
  readonly progress: number;
  readonly error: ApiErrorBody | null;
}

let nextKey = 0;

export function useUploadInto<R>(attach: (attachmentId: Id) => Promise<R>, onAttached: (result: R) => void) {
  const t = useCopy();
  const { api } = useServices();
  const announce = useAnnounce();
  const [pending, setPending] = useState<readonly Pending[]>([]);
  const handles = useRef(new Map<string, UploadHandle>());

  useEffect(() => {
    const live = handles.current;
    return () => {
      for (const handle of live.values()) handle.cancel();
      live.clear();
    };
  }, []);

  const patch = useCallback((key: string, change: Partial<Pending>) => {
    setPending((current) => current.map((item) => (item.key === key ? { ...item, ...change } : item)));
  }, []);
  const remove = useCallback((key: string) => {
    handles.current.get(key)?.cancel();
    handles.current.delete(key);
    setPending((current) => current.filter((item) => item.key !== key));
  }, []);

  const add = useCallback(
    (files: readonly File[]) => {
      for (const file of files) {
        nextKey += 1;
        const key = `upload-${String(nextKey)}`;
        setPending((current) => [...current, { key, file, progress: 0, error: null }]);
        const handle = api.upload(file, {
          name: file.name,
          ...(file.type === '' ? {} : { mimeType: file.type }),
          onProgress: ({ loadedBytes, totalBytes }) => {
            patch(key, { progress: totalBytes === 0 ? 1 : Math.min(1, loadedBytes / totalBytes) });
          },
        });
        handles.current.set(key, handle);
        void handle.done.then(async (outcome) => {
          handles.current.delete(key);
          if (outcome.kind === 'cancelled') return;
          if (outcome.kind === 'error') {
            patch(key, { error: outcome.error });
            announce(t('agents.common.uploadFailed', { name: file.name }), 'assertive');
            return;
          }
          try {
            onAttached(await attach(outcome.attachment.id));
            setPending((current) => current.filter((item) => item.key !== key));
            announce(t('agents.common.uploaded', { name: file.name }));
          } catch (error) {
            patch(key, { error: toApiErrorBody(error) });
            announce(t('agents.common.uploadFailed', { name: file.name }), 'assertive');
          }
        });
      }
    },
    [api, attach, onAttached, patch, announce, t],
  );

  /** The files in flight, as FileStatusList rows (append them after the container's own). */
  const items: readonly FileStatusItem[] = pending.map((item) => {
    const actions: readonly MenuItemSpec[] = [
      {
        id: 'remove',
        label: t('agents.common.remove'),
        icon: 'close',
        onSelect: () => {
          remove(item.key);
        },
      },
    ];
    return {
      id: item.key,
      name: item.file.name,
      mimeType: item.file.type,
      sizeBytes: item.file.size,
      status:
        item.error !== null
          ? { tone: 'danger', label: errorText(item.error) }
          : { tone: 'accent', label: t('agents.common.uploading'), progress: item.progress },
      actions,
    };
  });

  return { add, items };
}
