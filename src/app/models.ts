/**
 * 3D model files (capability `threeD`): the loader the UI library's ModelViewer and the Apps model block take, over
 * the model proxy (`ApiClient.fetchModel`, GET /v1/media/proxy/model: the webview never fetches a remote URL itself).
 * Shared glue: the Files preview and the apps runtime both use it, and features never import each other.
 */
import { useCallback, useMemo } from 'react';
import type { AppModelLoader, ModelSource } from '@cuckcode/ui';
import { useServices } from './services.ts';

/** Fetches a model's bytes by its remote URL through the model proxy. */
export function useModelLoader(): AppModelLoader {
  const { api } = useServices();
  return useCallback((url: string, signal: AbortSignal) => api.fetchModel(url, { signal }), [api]);
}

/**
 * A ModelViewer's source for a remote file (null without a URL). `version` joins the key, so a replaced file (same
 * URL, a new `updatedAt`) loads again.
 */
export function useModelSource(url: string | null, version = ''): ModelSource | null {
  const load = useModelLoader();
  return useMemo(
    () => (url === null ? null : { key: `${url}#${version}`, load: (signal: AbortSignal) => load(url, signal) }),
    [url, version, load],
  );
}
