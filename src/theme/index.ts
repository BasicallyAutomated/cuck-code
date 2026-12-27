/**
 * Theme, zoom and personalisation: device-local view preferences (./theme-controller.ts, ./zoom-controller.ts,
 * ./personalize-controller.ts).
 */
export {
  createThemeController,
  parseThemePreference,
  THEME_ATTRIBUTE,
  THEME_PREFERENCES,
  type ThemeController,
  type ThemeControllerOptions,
  type ThemePlatform,
} from './theme-controller.ts';
export {
  createZoomController,
  DEFAULT_ZOOM,
  snapZoom,
  ZOOM_LEVELS,
  type ZoomController,
  type ZoomPlatform,
} from './zoom-controller.ts';
export { registerZoomShortcuts, ZOOM_SHORTCUT_BINDINGS, ZOOM_SHORTCUT_IDS } from './shortcuts.ts';
export {
  ThemeContext,
  useOsSignals,
  usePersonalization,
  useThemePreference,
  useThemeServices,
  useZoomLevel,
  type ThemeServices,
} from './context.ts';
export {
  createPersonalizeController,
  type PersonalizeController,
  type PersonalizeControllerOptions,
  type OsSignals,
  type PersonalizeOrigin,
  type ThemeInfo,
} from './personalize-controller.ts';
