/**
 * The library's link to the platform adapter (UiHost): LinkBase opens external links and CodeBlock copies through it,
 * so a host has one external-URL path and one clipboard implementation.
 *
 * UiProvider supplies the host its caller passes (the app's composition root passes `services.platform`, which is
 * Tauri's inside the native shell). Without one — isolated component tests, a host that wants the browser's own
 * behaviour — `platformHost` stands in: the Clipboard API and a new tab with `noopener`. The kit imports no
 * platform code of the app (A1.11).
 */
import { createContext, use } from 'react';
import type { UiHost } from '../types.ts';

export const platformHost: UiHost = {
  openExternal: (url) => {
    const opened = window.open(url, '_blank', 'noopener,noreferrer');
    return Promise.resolve(opened !== null);
  },
  copyText: (text) =>
    navigator.clipboard.writeText(text).then(
      () => true,
      () => false,
    ),
};

export const UiHostContext = createContext<UiHost | null>(null);

/** The platform services the library uses (UiProvider's `host`, else `platformHost`). */
export function useUiHost(): UiHost {
  return use(UiHostContext) ?? platformHost;
}
