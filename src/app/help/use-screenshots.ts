/**
 * Screenshots for feedback (capability `help.feedbackScreenshot`): each picked picture goes through `api.upload`
 * (chunked, with progress, inside api.worker) and becomes an attachment id the feedback names. Pictures in flight
 * show their progress; a failed one stays with Remove; each outcome is announced. Unmounting cancels what is left.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ApiErrorBody, Id } from '../../api/contract/index.ts';
import type { UploadHandle } from '../../api/index.ts';
import { useCopy } from '../../copy/index.ts';
import { useAnnounce, type FileStatusItem } from '@cuckcode/ui';
import { useServices } from '../services.ts';

interface Shot {
  readonly key: string;
  readonly file: File;
  readonly progress: number;
  readonly attachmentId: Id | null;
  readonly error: ApiErrorBody | null;
}

export interface Screenshots {
  readonly items: readonly FileStatusItem[];
  readonly count: number;
  /** Uploaded attachments, in the order picked. */
  readonly attachmentIds: readonly Id[];
  /** Some are still uploading (the form waits). */
  readonly busy: boolean;
  readonly add: (files: readonly File[]) => void;
  readonly clear: () => void;
}

let nextKey = 0;

export function useScreenshots(max: number): Screenshots {
  const t = useCopy();
  const { api } = useServices();
  const announce = useAnnounce();
  const [shots, setShots] = useState<readonly Shot[]>([]);
  const handles = useRef(new Map<string, UploadHandle>());

  useEffect(() => {
    const live = handles.current;
    return () => {
      for (const handle of live.values()) handle.cancel();
      live.clear();
    };
  }, []);

  const patch = useCallback((key: string, change: Partial<Shot>) => {
    setShots((current) => current.map((shot) => (shot.key === key ? { ...shot, ...change } : shot)));
  }, []);

  const remove = useCallback((key: string) => {
    handles.current.get(key)?.cancel();
    handles.current.delete(key);
    setShots((current) => current.filter((shot) => shot.key !== key));
  }, []);

  const add = useCallback(
    (files: readonly File[]) => {
      for (const file of files.slice(0, Math.max(0, max - shots.length))) {
        nextKey += 1;
        const key = `screenshot-${String(nextKey)}`;
        setShots((current) => [...current, { key, file, progress: 0, attachmentId: null, error: null }]);
        const handle = api.upload(file, {
          name: file.name,
          ...(file.type === '' ? {} : { mimeType: file.type }),
          onProgress: ({ loadedBytes, totalBytes }) => {
            patch(key, { progress: totalBytes === 0 ? 1 : Math.min(1, loadedBytes / totalBytes) });
          },
        });
        handles.current.set(key, handle);
        void handle.done.then((outcome) => {
          handles.current.delete(key);
          if (outcome.kind === 'cancelled') return;
          if (outcome.kind === 'error') {
            patch(key, { error: outcome.error });
            announce(t('help.feedback.screenshot.failed', { name: file.name }), 'assertive');
            return;
          }
          patch(key, { attachmentId: outcome.attachment.id, progress: 1 });
          announce(t('help.feedback.screenshot.uploaded', { name: file.name }));
        });
      }
    },
    [api, announce, max, patch, shots.length, t],
  );

  const clear = useCallback(() => {
    for (const handle of handles.current.values()) handle.cancel();
    handles.current.clear();
    setShots([]);
  }, []);

  const items = shots.map((shot): FileStatusItem => ({
    id: shot.key,
    name: shot.file.name,
    mimeType: shot.file.type,
    sizeBytes: shot.file.size,
    ...(shot.error !== null
      ? { status: { tone: 'danger', label: t(`errors.code.${shot.error.code}`) } }
      : shot.attachmentId === null
        ? { status: { tone: 'accent', label: t('help.feedback.screenshot.uploading'), progress: shot.progress } }
        : {}),
    actions: [
      {
        id: 'remove',
        label: t('help.feedback.screenshot.remove', { name: shot.file.name }),
        icon: 'trash',
        onSelect: () => {
          remove(shot.key);
        },
      },
    ],
  }));

  return {
    items,
    count: shots.length,
    attachmentIds: shots.flatMap((shot) => (shot.attachmentId === null ? [] : [shot.attachmentId])),
    busy: shots.some((shot) => shot.attachmentId === null && shot.error === null),
    add,
    clear,
  };
}
