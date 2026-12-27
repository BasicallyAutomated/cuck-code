/** Globals available inside workers (Vite `define`s apply to worker bundles too). */
declare const __TAURI_BUILD__: boolean;
declare const __DEV_SURFACES__: boolean;
declare const __BUILD_ID__: string;
/** package.json version (the single version source; Tauri reads it too). */
declare const __APP_VERSION__: string;
/** The backend this build uses (config/app.config.ts resolveApiMode): api.worker bundles only that one. */
declare const __API_MODE__: 'mock' | 'http';

interface ImportMetaEnv {
  readonly DEV: boolean;
  readonly PROD: boolean;
  readonly MODE: string;
  /** Another API server for this build (with VITE_API_MODE=http), read by api.worker. Default API_BASE_URL. */
  readonly VITE_API_BASE_URL?: string;
  readonly [key: string]: string | boolean | undefined;
}
interface ImportMeta {
  readonly env: ImportMetaEnv;
}
