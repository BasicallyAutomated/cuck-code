/**
 * The app's half of the code-app bridge (capability `apps.code`, read by the callers, never here): what a code app's
 * frame (AppCodeFrame, packages/ui/src/Apps) may ask, served by the apps API for ONE app — its own storage, a question to the
 * assistant, a fetch through the backend's proxy. AppCodeFrame has already validated the message and checked the
 * app's declared permissions; the server checks them again (docs/recipes/connect-app-hosting.md).
 *
 * Shared behaviour (src/app), because the Apps tab and the chat's app panel both run code apps and features never
 * import each other.
 */
import { useMemo } from 'react';
import { APPS_ORIGIN, APPS_RUNTIME_PATH } from '../../../config/app.config.ts';
import type { Id } from '../../api/contract/index.ts';
import type { AppBridgeHandlers } from '@cuckcode/ui';
import { useServices } from '../services.ts';

/** The user-content origin's runtime page, or null: no origin configured (the frame then uses `srcdoc`). */
export const APP_RUNTIME_URL: string | null = APPS_ORIGIN === null ? null : `${APPS_ORIGIN}${APPS_RUNTIME_PATH}`;

/** The bridge handlers of one app, over the apps API (stable while `appId` is). */
export function useAppBridgeHandlers(appId: Id): AppBridgeHandlers {
  const { api } = useServices();
  return useMemo<AppBridgeHandlers>(
    () => ({
      storageGet: async (key) => {
        const { entries } = await api.getAppStorage(appId);
        return Object.hasOwn(entries, key) ? (entries[key] ?? null) : null;
      },
      storageSet: async (key, value) => {
        await api.setAppStorageItem(appId, key, { value });
      },
      storageRemove: async (key) => {
        await api.setAppStorageItem(appId, key, { value: null });
      },
      storageKeys: async () => Object.keys((await api.getAppStorage(appId)).entries),
      ask: async (prompt) => (await api.askAppAssistant(appId, { prompt })).text,
      fetchUrl: async (url) => api.proxyAppFetch(appId, { url }),
    }),
    [api, appId],
  );
}
