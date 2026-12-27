# Platform adapter and branding

The `Platform` adapter (web and Tauri), theme and boot, and the branding pipeline with design variants. Overview: [Architecture](README.md).

## Platform adapter

`src/platform/types.ts` defines `Platform`; the app reaches it through `getPlatform()` (resolved once in the
composition root) or `useServices().platform`.

| Member                                              | Web (`web.ts`)                                                        | Tauri (`tauri/adapter.ts`, extends web)                                                           |
| --------------------------------------------------- | --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| `kind`, `os`, `formFactor`, `modKey`, `finePointer` | detected (`src/lib/platform-detect.ts`)                               | `kind: 'tauri'`                                                                                   |
| `openExternal(url)`                                 | allowlist check, then `window.open` (noopener) or a mailto navigation | same allowlist, then `window.open` → Rust `on_new_window` → `is_external_allowed` → the OS opener |
| `copyText(text)`                                    | `writeText` started synchronously in the gesture; legacy fallback     | inherited                                                                                         |
| `systemTheme()`, `subscribeSystemTheme()`           | `prefers-color-scheme`                                                | inherited                                                                                         |
| `applyThemePreference()`, `readNativeTheme?()`      | no-op / absent                                                        | `setTheme` (window + app), window `theme()` for the Linux workaround                              |
| `revealWindow()`                                    | no-op                                                                 | `show()` + `setFocus()` after the first commit                                                    |
| `setZoom(factor)`                                   | no-op (browser zoom applies)                                          | webview zoom                                                                                      |
| `storage`                                           | `localStorage`, never throws                                          | inherited                                                                                         |
| `log(level, event, fields)`                         | console in dev and e2e builds; silent in production                   | plugin-log (stdout + log file); content-free by policy                                            |

- The Tauri adapter is a dynamic import that exists only when `__TAURI_BUILD__` is true **and** the runtime reports
  Tauri; web builds dead-code-eliminate it, and `check:threads` fails if `@tauri-apps` reaches `dist/web`. A Tauri
  build opened in a plain browser falls back to the web adapter, and so does a Tauri adapter that fails to load.
- The hub adapter (`src/platform/hub.ts`) is a dynamic import that exists only in the hub build (`__HUB_BUILD__`): the
  web adapter with `Platform.hub`, its postMessage bridge to the AutoHUB page that frames it (title, path, theme,
  external links, toasts, session renewal). [The hub build](hub-build.md) has the messages.
- `toAllowedExternalUrl` (web.ts) mirrors Rust's `is_external_allowed` (`src-tauri/src/navigation.rs`) rule for
  rule — http(s) without credentials, mailto reduced to address + subject + body — and a unit test runs Rust's
  cases against it.
- The capability file (`src-tauri/capabilities/main.json`) grants exactly what the adapter calls; a Rust test
  diffs the resolved ACL against `src-tauri/tests/acl.snapshot`.
- Startup (`src/app/startup.ts`): after the first commit the window is revealed, then the idle prefetch, the Web
  Vitals observers and (web) the offline shell start; in Tauri builds the app then logs the one `app-ready` smoke line (both worker handshakes, CSP violation count). See
  [native-builds.md](../native-builds.md#smoke-test-the-app-ready-line).

### Theme and boot

- `theme-boot` is a generated classic script loaded from `<head>` before any stylesheet (external, never inline). It
  applies the stored theme (`data-theme` only for an explicit light/dark choice), sets `data-layout`, starts the CSP
  violation collector, and reveals the static boot-error block if the app fails to commit (module load or parse
  failure, uncaught error before first commit, or a watchdog after `load`).
- `ThemeController`: `system` leaves `data-theme` unset so `color-scheme: light dark` follows the OS; an explicit
  choice sets it and syncs the native title bar. On Linux it never calls `setTheme(null)` at startup and, after a
  return to "system", trusts the window's `theme()` rather than the media query (tao#1378; see
  [compat.md](../compat.md#known-engine-issues)).
- `ZoomController`: 80–200 % in fixed steps through `setZoom` in Tauri only; on the web the browser's zoom is left
  alone and the zoom shortcuts have no web binding.

## Branding pipeline

`brand/brand.config.ts` is read through the `#brand` package import everywhere (honouring `BRAND_FILE`). At build
time `tools/vite-plugin-brand` validates it and generates `virtual:brand-tokens.css` (the `@layer` order, every
design token as a CSS custom property with `light-dark()` colors, precomputed hover/active shades, reduced-motion,
`prefers-contrast` and forced-colors remaps, `syn-*` classes), `virtual:brand-fonts`, `virtual:brand-assets` and the
branded `index.html`. `pnpm brand:sync` writes the brand-derived files outside the frontend. Details:
[rebranding.md](../rebranding.md).

### Design variants and the tuning panel

- **Variants:** `brand/variants/<name>.ts` are complete brand files (the main brand spread, with changes on top).
  `pnpm brand:variants` lists them, `pnpm brand:use <name>` points the dev server at one (a gitignored `.active-variant` file in `brand/`,
  not committed; builds and tests always use the main brand), `pnpm brand:promote <name>` writes one into
  `brand/brand.config.ts`. `pnpm brand:check` validates every variant (`scripts/brand-variants.ts`), so a saved
  variant cannot rot.
- **Tuning panel:** `/__gallery?tune` (dev surfaces only, like the gallery) opens a panel
  (`src/features/dev-gallery/tune/`) that overrides the token custom properties live, runs the brand's contrast
  pairs on the tuned values, and copies the result as a config fragment or downloads it as a variant. Nothing is
  written to disk. Steps: [rebranding › Experimenting with designs](../rebranding.md#experimenting-with-designs).
