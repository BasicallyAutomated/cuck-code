/** The hub page's path, kept in step with the app's router (the hub build; src/platform/hub.ts). */
import type { PlatformHub } from '../platform/index.ts';
import { appPath } from './route-paths.ts';
import type { AppRouter } from './router.tsx';

/**
 * Keeps the hub's page and this frame on one path (src/platform/hub.ts): every navigation is told to the hub
 * (`cuck-hub:path`, the app path without the frame's base), and a path the hub asks for is navigated to, unless it is
 * already on screen. Answers the unsubscribe.
 */
export function followHub(hub: PlatformHub, router: Pick<AppRouter, 'state' | 'subscribe' | 'navigate'>): () => void {
  // The router's location keeps its basename (the frame door's path): the hub is told the app path, without it.
  const pathOf = (location: { readonly pathname: string; readonly search: string; readonly hash: string }): string =>
    `${appPath(location.pathname)}${location.search}${location.hash}`;
  let current = pathOf(router.state.location);
  hub.postPath(current);
  const offRouter = router.subscribe((state) => {
    const next = pathOf(state.location);
    if (next === current) return;
    current = next;
    hub.postPath(next);
  });
  const offHub = hub.onPath((path) => {
    if (path === current) return;
    void router.navigate(path);
  });
  return () => {
    offRouter();
    offHub();
  };
}
