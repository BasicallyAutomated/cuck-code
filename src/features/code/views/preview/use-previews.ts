/**
 * The Previews panel's server state: one query (the project's live preview and published pages, under the
 * workspace's keys so a refresh reaches it) and the actions every dialog shares. Opening answers a short-lived
 * capability link, which goes to the platform's external opener: a preview or a page is the project's own code and
 * runs as a full window at an opaque origin, never inside the app (inside AutoHUB, through the hub's preview door).
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';
import type { PreviewOpen, PreviewsData } from '../../../../api/contract/index.ts';
import { toApiErrorBody } from '../../../../app/shell/index.ts';
import { useServices } from '../../../../app/services.ts';
import { useCopy } from '../../../../copy/index.ts';
import { useToast } from '@cuckcode/ui';
import { useWorkspace } from '../../state/workspace.ts';
import { HubPreviewUnavailable, previewTarget } from './preview-url.ts';

export function usePreviewsKey(): readonly unknown[] {
  const { keys } = useWorkspace();
  return [...keys.root, 'previews'];
}

export function usePreviews() {
  const { api } = useServices();
  const { project } = useWorkspace();
  const key = usePreviewsKey();
  return useQuery<PreviewsData>({
    queryKey: key,
    queryFn: ({ signal }) => api.getPreviews(project.id, { signal }),
  });
}

/** After a change: the panel reads the server again. */
export function useRefreshPreviews(): () => void {
  const client = useQueryClient();
  const key = usePreviewsKey();
  return useCallback(() => {
    void client.invalidateQueries({ queryKey: key });
  }, [client, key]);
}

/** A failed action, in words for a toast. */
export function useFailure(): (error: unknown) => void {
  const t = useCopy();
  const toast = useToast();
  return useCallback(
    (error: unknown) => {
      toast.show({ tone: 'danger', title: t('code.previews.failed', { reason: toApiErrorBody(error).message }) });
    },
    [t, toast],
  );
}

/** Opens a live preview or a page in a new window (inside AutoHUB, through the hub's preview door: ./preview-url.ts). */
export function useOpenPreview(open: (signal?: AbortSignal) => Promise<PreviewOpen>) {
  const { platform } = useServices();
  const t = useCopy();
  const toast = useToast();
  const failure = useFailure();
  const refresh = useRefreshPreviews();
  return useMutation({
    mutationFn: async () => previewTarget(platform, await open()),
    onSuccess: async (target) => {
      await platform.openExternal(target.url);
      refresh();
    },
    onError: (error) => {
      if (error instanceof HubPreviewUnavailable) {
        toast.show({ tone: 'danger', title: t('code.livePreview.hubUnavailable') });
        return;
      }
      failure(error);
    },
  });
}

/** Stops or restarts the project's live preview's dev server, then the panel reads the server again. */
export function useControlLive(action: 'stop' | 'restart') {
  const { api } = useServices();
  const t = useCopy();
  const toast = useToast();
  const failure = useFailure();
  const refresh = useRefreshPreviews();
  const { project } = useWorkspace();
  return useMutation({
    mutationFn: async () =>
      action === 'stop' ? await api.stopLivePreview(project.id) : await api.restartLivePreview(project.id),
    onSuccess: () => {
      toast.show({
        tone: 'success',
        title: action === 'stop' ? t('code.previews.live.stoppedDone') : t('code.previews.live.restartedDone'),
      });
      refresh();
    },
    onError: failure,
  });
}

/** `npm run dev -- --host 127.0.0.1` as argv (words split on spaces; empty: none). */
export function commandOf(text: string): readonly string[] | null {
  const words = text.split(/\s+/).filter((word) => word !== '');
  return words.length === 0 ? null : words;
}
