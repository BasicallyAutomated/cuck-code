/**
 * External links inside the Tauri webview. Every external `<a>` the app renders (LinkBase: markdown links in
 * replies, docs links) carries `target="_blank"`, and a browser opens those itself — but a webview has to hand
 * them to the shell, and not every engine does: WebKitGTK (Linux) drops an anchor's new-window request before
 * Tauri's `on_new_window` handler runs (wry / tauri-runtime-wry deny a request without a parsable URL), so a
 * click on any external link did nothing at all. `window.open` reaches `on_new_window` on every platform.
 *
 * So the adapter routes every activation of a new-window anchor through its own `openExternal` (the allowlist,
 * then `window.open(…, 'noopener,noreferrer')` → Rust's `on_new_window` → `is_external_allowed` → the OS
 * opener): one path on every platform, and the engine's own anchor handling never runs. One capture-phase
 * listener on the document sees the activation before any component can stop its propagation:
 *  - `click` covers the primary button with or without modifiers (Ctrl/Cmd/Shift-click would open a tab or
 *    window, which in the app means "open externally" too) and keyboard activation (Enter fires `click`);
 *  - `auxclick` with the middle button (open in a new tab).
 * An activation something already cancelled is left alone. In-app links (no `target`) are not touched: the
 * router handles them, and `on_navigation` guards anything else.
 */

/** Opens an external URL the way the platform does (`Platform.openExternal`). */
export type OpenExternal = (url: string) => unknown;

const MIDDLE_BUTTON = 1;

/** The new-window anchor an activation landed in, if any. */
function newWindowAnchor(target: EventTarget | null): HTMLAnchorElement | null {
  if (!(target instanceof Element)) return null;
  const anchor = target.closest('a[href]');
  if (!(anchor instanceof HTMLAnchorElement) || anchor.target.toLowerCase() !== '_blank') return null;
  return anchor;
}

const installed = new WeakSet<Document>();

/**
 * Routes activations of `target="_blank"` anchors in `doc` to `open`, once per document (later calls are
 * no-ops and return a no-op). Returns the uninstaller (tests).
 */
export function routeNewWindowLinks(doc: Document, open: OpenExternal): () => void {
  if (installed.has(doc)) return () => undefined;
  installed.add(doc);
  const onActivate = (event: MouseEvent): void => {
    if (event.defaultPrevented) return;
    if (event.type === 'auxclick' && event.button !== MIDDLE_BUTTON) return;
    const anchor = newWindowAnchor(event.target);
    if (!anchor) return;
    event.preventDefault();
    Promise.resolve(open(anchor.href)).catch(() => undefined);
  };
  doc.addEventListener('click', onActivate, { capture: true });
  doc.addEventListener('auxclick', onActivate, { capture: true });
  return () => {
    doc.removeEventListener('click', onActivate, { capture: true });
    doc.removeEventListener('auxclick', onActivate, { capture: true });
    installed.delete(doc);
  };
}
