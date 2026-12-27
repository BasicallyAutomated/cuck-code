/**
 * Hidden-page emulation for every engine (headless browsers never report a page as hidden, and CDP's
 * lifecycle freeze does not apply to visible pages — see ./cdp.ts). While "hidden":
 *  - `document.visibilityState` / `document.hidden` report hidden and `visibilitychange` fires;
 *  - new requestAnimationFrame callbacks are held back and run on the first real frame after `show()`;
 *    the ids handed out meanwhile stay valid for cancelAnimationFrame until the callback runs.
 * Timers, ResizeObserver and already-scheduled frames still run, so this exercises the app's
 * visibility handlers (re-pin on visible, flush on hidden) but is NOT a real rendering suspension;
 * the native WDIO minimize-during-stream case stays authoritative.
 *
 * Usable two ways:
 *  - Vitest browser mode: `const visibility = installVisibilityControl()`.
 *  - Playwright: `const visibility = await page.evaluateHandle(installVisibilityControl)`;
 *    `await visibility.evaluate((v) => v.hide())`.
 *
 * SELF-CONTAINED on purpose (Playwright serializes the function source). Install once per document.
 */

export interface VisibilityControl {
  hide(): void;
  show(): void;
  readonly hidden: boolean;
  /** rAF callbacks requested while hidden (each was deferred, not dropped). */
  readonly deferredFrames: number;
  /**
   * Restores the native getters and rAF. Deferred callbacks are scheduled normally; ids handed out while
   * hidden can no longer be cancelled afterwards (the native cancelAnimationFrame does not know them).
   */
  uninstall(): void;
}

export function installVisibilityControl(): VisibilityControl {
  // The prototype getters stay reachable through Reflect.get with `document` as the receiver.
  const nativeVisibility = (): DocumentVisibilityState => Reflect.get(Document.prototype, 'visibilityState', document);
  const nativeHidden = (): boolean => Reflect.get(Document.prototype, 'hidden', document);
  // Window operations are own properties of the global object: keep the descriptors to restore them.
  const rafDescriptor = Object.getOwnPropertyDescriptor(window, 'requestAnimationFrame');
  const cancelDescriptor = Object.getOwnPropertyDescriptor(window, 'cancelAnimationFrame');
  const restore = (name: string, descriptor: PropertyDescriptor | undefined): void => {
    if (descriptor) Object.defineProperty(window, name, descriptor);
    else Reflect.deleteProperty(window, name);
  };
  const nativeRaf = window.requestAnimationFrame.bind(window);
  const nativeCancel = window.cancelAnimationFrame.bind(window);

  let hidden = false;
  let deferredFrames = 0;
  // Negative ids can never collide with the positive ids the engine hands out.
  let nextDeferredId = -1;
  // Requested while hidden, not scheduled yet.
  const deferred = new Map<number, FrameRequestCallback>();
  // Scheduled by show()/uninstall() but not run yet: deferred id → the engine's id. The app still holds
  // the deferred id (e.g. to cancel on unmount), so cancelAnimationFrame must translate it.
  const flushed = new Map<number, number>();

  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    get: () => (hidden ? 'hidden' : nativeVisibility()),
  });
  Object.defineProperty(document, 'hidden', {
    configurable: true,
    get: () => hidden || nativeHidden(),
  });
  window.requestAnimationFrame = (callback: FrameRequestCallback): number => {
    if (!hidden) return nativeRaf(callback);
    const id = nextDeferredId;
    nextDeferredId -= 1;
    deferredFrames += 1;
    deferred.set(id, callback);
    return id;
  };
  window.cancelAnimationFrame = (id: number): void => {
    if (deferred.delete(id)) return;
    const nativeId = flushed.get(id);
    if (nativeId === undefined) {
      nativeCancel(id);
      return;
    }
    flushed.delete(id);
    nativeCancel(nativeId);
  };

  const flushDeferred = (): void => {
    const pending = [...deferred];
    deferred.clear();
    for (const [id, callback] of pending) {
      const nativeId = nativeRaf((time) => {
        flushed.delete(id);
        callback(time);
      });
      flushed.set(id, nativeId);
    }
  };
  const setHidden = (next: boolean): void => {
    if (hidden === next) return;
    hidden = next;
    document.dispatchEvent(new Event('visibilitychange'));
    if (!next) flushDeferred();
  };

  return {
    hide: () => {
      setHidden(true);
    },
    show: () => {
      setHidden(false);
    },
    get hidden() {
      return hidden;
    },
    get deferredFrames() {
      return deferredFrames;
    },
    uninstall: () => {
      hidden = false;
      // Deleting the own properties re-exposes the prototype getters.
      delete (document as { visibilityState?: unknown }).visibilityState;
      delete (document as { hidden?: unknown }).hidden;
      restore('requestAnimationFrame', rafDescriptor);
      restore('cancelAnimationFrame', cancelDescriptor);
      flushDeferred();
    },
  };
}
