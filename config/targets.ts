/**
 * Engine floor — the ONE place supported browser/webview versions are declared.
 *
 * Consumers (all derived, never hand-written elsewhere):
 *  - Vite `build.target` / `build.cssTarget`        → BUILD_TARGETS
 *  - Lightning CSS `targets` (via browserslist)      → BROWSERSLIST
 *  - eslint-plugin-compat, stylelint-no-unsupported-browser-features → BROWSERSLIST
 *  - TS `target`/`lib` = ES2023 (tsconfig.base.json) — ES2024+ built-ins crash on the WebKit floor.
 *
 * Why these numbers (see docs/compat.md):
 *  - safari 17.5 doubles as the WebKitGTK 2.50 proxy (Ubuntu 22.04 / Debian 12 / EPEL 10) and keeps the
 *    `-webkit-` prefixes WebKitGTK still needs (backdrop-filter, user-select). Raising it silently drops them.
 *  - Tauri macOS minimumSystemVersion is 15.0 (Safari 18+); WebView2 is evergreen (Chromium).
 *  - Firefox ESR 153 is the oldest maintained ESR; ESR 115 is explicitly unsupported.
 */
export const ENGINE_FLOOR = {
  chrome: 123,
  edge: 123,
  firefox: 153,
  safari: 17.5,
  ios_saf: 17.5,
  and_chr: 123,
} as const;

export type EngineName = keyof typeof ENGINE_FLOOR;

/** browserslist queries, e.g. `chrome >= 123`. */
export const BROWSERSLIST: readonly string[] = Object.entries(ENGINE_FLOOR).map(
  ([engine, version]) => `${engine} >= ${String(version)}`,
);

const BUILD_TARGET_NAME: Record<EngineName, string> = {
  chrome: 'chrome',
  edge: 'edge',
  firefox: 'firefox',
  safari: 'safari',
  ios_saf: 'ios',
  and_chr: 'chrome',
};

/** Vite/Rolldown target strings (`chrome123`, `safari17.5`, `ios17.5`, …), de-duplicated. */
export const BUILD_TARGETS: readonly string[] = [
  ...new Set(
    Object.entries(ENGINE_FLOOR).map(
      ([engine, version]) => `${BUILD_TARGET_NAME[engine as EngineName]}${String(version)}`,
    ),
  ),
];

/** Minimum native platform versions (Tauri bundle config + docs). */
export const NATIVE_FLOOR = {
  macOSMinimumSystemVersion: '15.0',
  windows: '10',
  webkitGtk: '2.50',
} as const;
