/**
 * Effects the shell runs per route: RouteFocus, the document title and (native release builds) the context
 * menu policy.
 */
import { useEffect, useRef, type RefObject } from 'react';
import { t } from '../../copy/index.ts';
import type { OsName, PlatformKind } from '../../platform/types.ts';
import { focusPageHeading } from './focus.ts';
import type { PageId, PageTitleKey } from './route-handle.ts';

/**
 * RouteFocus: when the matched PAGE changes, reset the main scroller and move focus to the new page's h1, so
 * keyboard and screen-reader users land at the top of the content they navigated to.
 *  - Keyed by page id, not location: a param change (/chat/a → /chat/b) or a search change is the same page,
 *    whose own focus rules apply (e.g. focus stays in the conversation list).
 *  - Never on the first page of the session (incl. the `/` redirect): initial focus stays with the document.
 */
export function useRouteFocus(pageId: PageId | null, mainRef: RefObject<HTMLElement | null>): void {
  // undefined = nothing rendered yet; null = a non-page match (redirect in flight). Neither counts as "from".
  const previous = useRef<PageId | null | undefined>(undefined);
  useEffect(() => {
    const from = previous.current;
    previous.current = pageId;
    if (from === undefined || from === null || pageId === null || from === pageId) return;
    const main = mainRef.current;
    if (!main) return;
    main.scrollTop = 0;
    focusPageHeading(main);
  }, [pageId, mainRef]);
}

/**
 * `{page} – {appName}` in browsers (history entries, tabs, bookmarks). Native windows keep the plain app
 * name as their title, so the document title is left alone there.
 */
export function useDocumentTitle(titleKey: PageTitleKey | null, kind: PlatformKind): void {
  useEffect(() => {
    if (kind !== 'web' || titleKey === null) return;
    document.title = t('shell.pageTitle', { page: t(titleKey) });
  }, [titleKey, kind]);
}

const EDITABLE_SELECTOR = 'input, textarea, [contenteditable]:not([contenteditable="false"])';

/**
 * Native builds: no webview context menu (Reload / Inspect / Back make no sense in an app window). `tauri dev`
 * keeps it (Inspect). The app's own menus still open: they handle the right-click themselves.
 *  - Linux (WebKitGTK): never, anywhere — the app's text menu (NativeTextMenu.tsx) gives text fields, the editors
 *    and selected text Cut / Copy / Paste / Select all instead. Taken in the capture phase, before any handler
 *    (one that stops the event, as the conversation list does off a conversation, still never lets it through).
 *  - Elsewhere (WebView2, WKWebView): kept on editable fields and over a text selection, where the platform's own
 *    cut / copy / paste (and spelling) belong.
 */
export function useNativeContextMenuPolicy(kind: PlatformKind, os: OsName): void {
  useEffect(() => {
    if (kind !== 'tauri' || import.meta.env.DEV) return undefined;
    if (os === 'linux') {
      const suppress = (event: MouseEvent): void => {
        event.preventDefault();
      };
      window.addEventListener('contextmenu', suppress, { capture: true });
      return () => {
        window.removeEventListener('contextmenu', suppress, { capture: true });
      };
    }
    const onContextMenu = (event: MouseEvent): void => {
      const target = event.target;
      if (target instanceof Element && target.closest(EDITABLE_SELECTOR) !== null) return;
      const selection = document.getSelection();
      if (selection !== null && !selection.isCollapsed) return;
      event.preventDefault();
    };
    document.addEventListener('contextmenu', onContextMenu);
    return () => {
      document.removeEventListener('contextmenu', onContextMenu);
    };
  }, [kind, os]);
}
