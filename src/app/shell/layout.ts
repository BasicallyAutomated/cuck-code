/**
 * Layout class for React (compact | medium | expanded) from the brand breakpoints. The LayoutController
 * (src/lib/layout.ts) keeps `html[data-layout]` in sync for CSS; theme-boot already set it before first
 * paint with identical queries, so the first render and the first paint agree.
 *
 * The controller is a lazily created app-lifetime singleton (it only listens to two media queries). Tests
 * and the dev gallery can substitute one through LayoutControllerContext.
 */
import { brand } from '#brand';
import { createContext, use, useCallback, useSyncExternalStore } from 'react';
import { createLayoutController, type LayoutClass, type LayoutController } from '../../lib/layout.ts';

export type { LayoutClass } from '../../lib/layout.ts';

export const LayoutControllerContext = createContext<LayoutController | null>(null);

let appLayoutController: LayoutController | undefined;

function getAppLayoutController(): LayoutController {
  appLayoutController ??= createLayoutController(brand.breakpoints);
  return appLayoutController;
}

/** The app's layout class now, outside React (the prefetcher reads it when it starts a page's query). */
export function appLayout(): LayoutClass {
  return getAppLayoutController().getSnapshot();
}

export function useLayoutClass(): LayoutClass {
  const controller = use(LayoutControllerContext) ?? getAppLayoutController();
  const subscribe = useCallback((listener: () => void) => controller.subscribe(listener), [controller]);
  return useSyncExternalStore(subscribe, () => controller.getSnapshot());
}
