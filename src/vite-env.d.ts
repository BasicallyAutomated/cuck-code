/// <reference types="vite/client" />

/** True in builds/dev sessions running inside Tauri (dead-code-eliminates the Tauri adapter on the web). */
declare const __TAURI_BUILD__: boolean;
/** True in `vite` dev and `--mode e2e`: enables the gallery, the mock scenario switch and dev counters. */
declare const __DEV_SURFACES__: boolean;
/** Short build identifier (git sha or timestamp) reported by the app-ready smoke line. */
declare const __BUILD_ID__: string;
/** package.json version (the single version source; Tauri reads it too). */
declare const __APP_VERSION__: string;
/** This build's backend: `resolveApiMode` in config/app.config.ts (production: API_MODE; dev surfaces: mock). */
declare const __API_MODE__: 'mock' | 'http';
/** The brand file this build or dev session uses (repo-relative), and the `pnpm brand:use` variant (dev server only). */
declare const __BRAND_SOURCE__: { readonly file: string; readonly variant: string | null };

interface ImportMetaEnv {
  /** 'true' only in native e2e builds (`--features e2e`); statically replaced, so release builds drop the e2e hooks. */
  readonly VITE_E2E?: string;
  /** Another API server for this build (with VITE_API_MODE=http): staging, a local server. Default API_BASE_URL. */
  readonly VITE_API_BASE_URL?: string;
}

declare module 'virtual:brand-fonts' {}

declare module 'virtual:brand-themes' {
  /** The themes people may pick (`default` = the main brand first), with their page colours (theme-color metas). */
  export const THEMES: readonly {
    readonly id: string;
    readonly bg: { readonly light: string; readonly dark: string };
  }[];
  /** Loads the brand's reading font (its own lazy CSS chunk); null when the build offers none. */
  export const loadReadingFont: (() => Promise<void>) | null;
}

declare module 'virtual:brand-assets' {
  /** URL of the app icon SVG (generated from brand colors unless overridden). */
  export const iconUrl: string;
  /** URL of the logo SVG (generated unless overridden). */
  export const logoUrl: string;
}
