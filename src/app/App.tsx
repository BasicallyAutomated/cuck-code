/**
 * Root component: device-local view preferences (theme, zoom, personalisation), the app-wide shortcut registry, and the
 * router. Rendered by main.tsx inside the services, query-client and UI-library providers.
 */
import { useEffect, useMemo, useState } from 'react';
import { RouterProvider } from 'react-router/dom';
import { createShortcutRegistry } from '../lib/keyboard.ts';
import { loadReadingFont, THEMES } from 'virtual:brand-themes';
import {
  createPersonalizeController,
  createThemeController,
  createZoomController,
  registerZoomShortcuts,
  ThemeContext,
} from '../theme/index.ts';
import { followHub } from './hub-path.ts';
import { createAppRouter, type AppRouter } from './router.tsx';
import { useServices } from './services.ts';
import { ShortcutsContext } from './shell/shortcuts.ts';

/** One browser router per document: it owns history listeners, so it must never be created twice. */
let appRouter: AppRouter | undefined;
function getAppRouter(): AppRouter {
  appRouter ??= createAppRouter();
  return appRouter;
}

export function App() {
  const { platform } = useServices();
  // Constructing the controllers is side-effect free; they act only once started (below), which keeps
  // StrictMode's double-invoked initializers harmless.
  const [personalize] = useState(() => createPersonalizeController({ platform, themes: THEMES, loadReadingFont }));
  const [theme] = useState(() => createThemeController({ platform, themeColors: personalize.pageColors }));
  const [zoom] = useState(() => createZoomController({ platform }));
  const [shortcuts] = useState(() => createShortcutRegistry({ runtime: platform.kind, os: platform.os }));
  const themeServices = useMemo(() => ({ theme, zoom, personalize }), [theme, zoom, personalize]);

  useEffect(() => theme.start(), [theme]);
  useEffect(() => personalize.start(), [personalize]);
  useEffect(() => zoom.start(), [zoom]);
  // Bubble phase, so focused widgets (menus, the composer, dialogs) that handle a key first win. On
  // `document` rather than `window`: a shortcut can then stop its event before window-level listeners that
  // are not ours — Tauri's injected zoom script (see src/theme/shortcuts.ts).
  useEffect(() => shortcuts.attach(document), [shortcuts]);
  useEffect(() => registerZoomShortcuts(shortcuts, zoom), [shortcuts, zoom]);
  // The hub page (the hub build): the hub's URL follows the app's path, and the hub's back/forward moves the app.
  useEffect(() => (platform.hub === undefined ? undefined : followHub(platform.hub, getAppRouter())), [platform]);

  return (
    <ThemeContext value={themeServices}>
      <ShortcutsContext value={shortcuts}>
        <RouterProvider router={getAppRouter()} />
      </ShortcutsContext>
    </ThemeContext>
  );
}
