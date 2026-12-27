/**
 * Deep links in the app's UI (capability `reach.deepLinks`): `useCopyLink()` hands a feature a "Copy link" action for
 * one of its items (a message, a document) — the shareable URL (./links.ts) to the platform clipboard, said with a
 * toast; on the hub page, the hub's own URL for it — and `useOpenLink()` opens any accepted link in place (the desktop
 * app's scheme URLs, a push notification's link): its in-app path, or the not-found page for anything unknown.
 */
import { useCallback, useMemo } from 'react';
import { useNavigate } from 'react-router';
import { useCopy } from '../../copy/index.ts';
import { useToast } from '@cuckcode/ui';
import { paths } from '../route-paths.ts';
import type { Platform } from '../../platform/index.ts';
import { useServices } from '../services.ts';
import { linkContext, shareableLink } from './links.ts';
import { parseLink } from './router.ts';

/** The page's origin when it is a shareable web origin (null in the desktop app). */
const pageOrigin = (kind: 'web' | 'tauri'): string | null => (kind === 'web' ? window.location.origin : null);

/**
 * The URL "Copy link" copies: on the hub page (the hub build), the hub's own page URL with the link's app path, which
 * opens it in the frame (`Platform.hub.pageLink`); everywhere else the shareable link (./links.ts).
 */
export function copyableLink(
  platform: Pick<Platform, 'kind' | 'hub'>,
  kind: string,
  values: readonly string[],
): string {
  if (platform.hub !== undefined) return platform.hub.pageLink(paths.link(kind, values));
  return shareableLink(kind, values, pageOrigin(platform.kind));
}

/** `copy(kind, values)`: copies the item's link (call it inside the user's click: the clipboard needs the gesture). */
export function useCopyLink(): (kind: string, values: readonly string[]) => void {
  const t = useCopy();
  const toast = useToast();
  const { platform } = useServices();
  return useCallback(
    (kind, values) => {
      void platform.copyText(copyableLink(platform, kind, values)).then((copied) => {
        toast.show(
          copied
            ? { title: t('reach.link.copied'), tone: 'success' }
            : { title: t('reach.link.copyFailed'), tone: 'warning' },
        );
      });
    },
    [platform, toast, t],
  );
}

/** `open(url)`: an accepted link opens its `/l/…` path (the link route resolves it); anything else, the not-found page. */
export function useOpenLink(): (url: string) => void {
  const navigate = useNavigate();
  const { platform } = useServices();
  const context = useMemo(() => linkContext(pageOrigin(platform.kind)), [platform]);
  return useCallback(
    (url) => {
      const parsed = parseLink(url, context);
      void navigate(parsed === null ? paths.link('unknown', []) : paths.link(parsed.kind, parsed.values));
    },
    [navigate, context],
  );
}
