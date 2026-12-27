# Compatibility

Which browsers and webviews the skeleton supports, how that floor is enforced, what falls back where an engine
lacks a feature, and the engine bugs the code works around.

## Engine floor

One constant, `ENGINE_FLOOR` in `config/targets.ts`, declares every supported engine. Nothing else hand-writes a
version: the same list feeds Vite's `build.target` and `cssTarget` (`BUILD_TARGETS`), Lightning CSS (vendor
prefixes and syntax lowering), `eslint-plugin-compat` and `stylelint-no-unsupported-browser-features`
(`BROWSERSLIST`).

| Engine             | Floor | Notes                                                                                                         |
| ------------------ | ----- | ------------------------------------------------------------------------------------------------------------- |
| Chrome, Edge       | 123   | also WebView2 (evergreen) on Windows                                                                          |
| Chrome for Android | 123   |                                                                                                               |
| Firefox            | 153   | the oldest maintained ESR; ESR 115 is unsupported                                                             |
| Safari, iOS Safari | 17.5  | also the stand-in for **WebKitGTK 2.50** (Linux webview); keeps the `-webkit-` prefixes WebKitGTK still needs |

TypeScript compiles to `ES2023` (target and lib): TypeScript 6 defaults to ES2025, whose built-ins crash on the
WebKit floor. Raising `safari` in the floor silently drops `-webkit-` prefixes that WebKitGTK 2.50 needs
(`backdrop-filter`, `user-select`); raise it only together with the Linux floor.

### Native floors (`NATIVE_FLOOR`)

| Platform | Webview                                | Floor                                                       |
| -------- | -------------------------------------- | ----------------------------------------------------------- |
| macOS    | WKWebView = the installed Safari (18+) | macOS 15.0 (`bundle.macOS.minimumSystemVersion`, generated) |
| Windows  | WebView2, evergreen (Chromium)         | Windows 10                                                  |
| Linux    | system WebKitGTK (`webkit2gtk-4.1`)    | WebKitGTK 2.50 (`scrollbar-color` from 2.52.3)              |

Per-distribution packaging (`.deb` for Ubuntu 22.04+/Debian 12+, `.rpm` + EPEL for EL10, Flatpak for EL9 and
anything else) is in [native-builds.md](native-builds.md#artifact-matrix).

## How the floor is enforced

- **Build:** Vite/Rolldown and Lightning CSS lower syntax and add prefixes for exactly the floor.
- **Lint:** `eslint-plugin-compat` flags web APIs missing on the floor; `stylelint-no-unsupported-browser-features`
  flags CSS (its ignore list in `stylelint.config.js` names each exception and why). Local bans cover what those
  tools miss: `requestIdleCallback` and `scheduler.*` (use `src/lib/schedule.ts`), `navigator.userAgentData` (use
  `src/lib/platform-detect.ts`), `CloseWatcher`, invoker commands and `closedby`, `popover="hint"` (use the UI
  library's Dialog, Menu, Popover and Tooltip).
- **Tests:** Chromium on the host; Firefox and WebKit (and iPhone emulation) in the Playwright container; the
  `fallbacks` Playwright project forces the JS fallbacks below in Chromium; the real floor webview, WebKitGTK 2.50
  in Ubuntu 22.04, runs the native WebdriverIO suite in a container.

| Engine                       | Where it is tested                                                                                                                                                                                  |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Chromium                     | host (`pnpm check:host`): Vitest browser project, every Playwright project (desktop, Pixel, fallbacks, 320×256, 200 % text on desktop and on a phone), the rebrand run and Tier-B perf              |
| Firefox, WebKit (Playwright) | `docker/playwright/run.sh cross` (`BROWSERS` default `firefox,webkit` for the Vitest browser project; Playwright firefox, webkit and iPhone; plus the Chromium visual baselines this image renders) |
| WebKitGTK 2.50 (floor)       | `docker/run.sh smoke-deb` and `docker/run.sh e2e-linux` (installed `.deb`, WebdriverIO, under Xvfb; asserts which scrollbar path the webview takes)                                                 |
| WKWebView, WebView2          | CI jobs written; **not yet run on real machines** (backlog)                                                                                                      |

`docker/playwright/run.sh` honours `E2E_LANE` (default `container`) and `PW_WORKERS`, so it runs next to host lanes
and other container runs; `--help` lists its modes (`all`, `cross`, `vitest`, `e2e`, `perf`, `exec`) and variables.

Playwright's WebKit is not Safari or WKWebView; behaviour specific to Cocoa (Tab order, below) needs a real Mac.

## Per-engine fallbacks

| Feature                                  | Missing on                                                               | Fallback                                                                                                                                                                      | Where                                                 |
| ---------------------------------------- | ------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| `scrollbar-color` / `scrollbar-width`    | Safari < 26.2, WebKitGTK < 2.52.3                                        | `::-webkit-scrollbar*` under `@supports not (scrollbar-color: auto)` when the brand picks `scrollbar.legacyStrategy: 'webkit-pseudo'`; `'native'` keeps OS overlay scrollbars | `packages/ui/src/styles/scrollbars.css`, `UiProvider` |
| `field-sizing: content` (auto-grow)      | WebKitGTK 2.50, Safari < 26.2                                            | rAF-batched JS auto-grow (one measurement per frame, writes only on change), decided once per page                                                                            | `packages/ui/src/TextArea/autosize.ts`                |
| `scheduler.yield`, `requestIdleCallback` | Safari, WebKitGTK (and older Firefox)                                    | feature-detected `yieldToMain()` / `onIdle()` / `createSlicer()`                                                                                                              | `src/lib/schedule.ts`                                 |
| Scroll anchoring (`overflow-anchor`)     | Safari                                                                   | turned off everywhere; the timeline anchors itself, so all engines behave alike                                                                                               | `packages/ui/src/ScrollArea`                          |
| Async Clipboard API after an `await`     | Safari, WKWebView (lost user activation)                                 | `writeText` is started synchronously in the click handler; `execCommand('copy')` fallback for refusals and non-secure contexts                                                | `src/platform/web.ts` (CodeBlock copies through it)   |
| `isComposing` on the committing keydown  | WebKit (Safari, WKWebView, WebKitGTK)                                    | IME guard = `isComposing` OR `keyCode === 229` OR a composition-event flag                                                                                                    | `src/lib/ime.ts`                                      |
| Ctrl/Alt chords with AltGr               | Gecko (reports AltGraph for Ctrl+Alt on Windows and for Option on macOS) | AltGraph events ignored outside Apple platforms; Option characters matched through `event.code`; avoid Ctrl+Alt chords                                                        | `src/lib/keyboard.ts`                                 |
| Scrollers as implicit tab stops          | Firefox                                                                  | scrollers that are not named regions get an explicit `tabIndex=-1`                                                                                                            | `ScrollArea`, `VirtualList`                           |
| List semantics with `list-style: none`   | WebKit + VoiceOver, WebKitGTK                                            | explicit `role="list"` on markdown task lists                                                                                                                                 | `src/app/markdown/props.ts`                           |
| `-webkit-` prefixes                      | WebKitGTK 2.50                                                           | added by Lightning CSS from the floor (`safari 17.5`)                                                                                                                         | `vite.config.ts`                                      |
| Forced colors                            | Windows contrast themes, Firefox "override colors"                       | every color role remapped to CSS system colors; selected, current and pressed controls use the system Highlight pair                                                          | `tools/vite-plugin-brand/tokens.ts`                   |

## macOS Tab order: the `tabIndex` decision

Cocoa WebKit (Safari and WKWebView) leaves buttons out of the Tab order unless the user turned on macOS "Keyboard
navigation" (or Safari's "Press Tab to highlight each item"), and never focuses a button on click. Every other
engine does both.

**Decision:** the `Pressable` primitive — the only `<button>` in the app — renders an explicit `tabIndex={0}` unless
a composite passes its own roving `-1`/`0` (tabs, toggles, menu items). Buttons are therefore reachable with Tab on
macOS regardless of the system setting, and focus behaves the same on every engine.

- **Why:** the app is keyboard-first (composer, timeline feed, shortcuts) and its focus management (RouteFocus,
  focus restore under virtualization, "never focus `<body>`") assumes buttons are focusable. Without the
  normalization, macOS users with the default setting could not reach Send/Stop, the sidebar or dialogs by keyboard.
- **Cost:** on macOS this departs from the platform default for users who deliberately keep keyboard navigation off;
  they get every button in the Tab order, as on Windows and Linux.
- **Status:** covered by a unit test (`Pressable` defaults to `tabindex="0"` and keeps a roving value) and, natively,
  by the chat spec's real-input Tab / Shift+Tab case (`tests/native/specs/chat.e2e.ts`, Quartz events on macOS):
  green on 2026-10-16 on macOS 15.7.9 (WKWebView of Safari 18.6) with keyboard navigation at its default, off
  (`AppleKeyboardUIMode` unset). Every button of the composer row took focus in order.

## Unsupported engines

- Any browser below the floor: Chrome/Edge < 123, Firefox < 153 (including ESR 115), Safari or iOS Safari < 17.5,
  Chrome for Android < 123. Internet Explorer and legacy Edge are out of scope.
- WebKitGTK < 2.50, for example distributions whose `webkit2gtk-4.1` is older (some EPEL 10 trees still ship
  2.48.3; the RPM build fails rather than ship against it). EL9 has no `webkit2gtk-4.1` at all: use the Flatpak or
  a browser.
- The native app on macOS < 15 or Windows < 10. The web build in a supported browser remains an option there.
- AppImage is opt-in only: it freezes WebKitGTK 2.50.4 inside (no security updates until rebuilt).

What a user on an unsupported engine sees: the bundle targets ES2023, so an engine that cannot parse or run it
never commits the app. The pre-paint `theme-boot` script (a separate classic script) notices —
a script load or parse error, an uncaught error before the first commit, or a watchdog after `load` — and reveals the
static boot-error block from the copy catalog instead of leaving a blank page. Without JavaScript the `<noscript>`
notice shows.

## Known engine issues

| Issue                                                                                                                                                          | Workaround                                                                                                                                                                                                                                                          |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Packaged WebView2 can hang requests made from inside a worker** (WebView2Feedback#4926, tauri#15755)                                                         | Desktop workers ship as one self-contained file (no runtime chunk loading; a Node test builds them with the `tauri` settings and runs them as classic scripts). A missing `ready` handshake within 10 s counts as a crash → respawn → circuit breaker → plain text. |
| **Linux theme (tao#1378):** `setTheme(null)` forces GTK prefer-dark off and emits a synthetic light change; `onThemeChanged` never reaches the window on Linux | Never call `setTheme(null)` at startup; on a return to "system", pin `data-theme` to the window's `theme()` and re-read it on every media change and window focus. The GTK header bar may lag a switch.                                                             |
| Without an XDG desktop portal (minimal window managers, containers) the OS theme reads as light                                                                | none needed; choose light/dark explicitly in Settings                                                                                                                                                                                                               |
| **Blank or flickering window** on some NVIDIA/Wayland setups, VMs and containers (WebKitGTK DMA-BUF renderer)                                                  | start with `WEBKIT_DISABLE_DMABUF_RENDERER=1` (and if needed `WEBKIT_DISABLE_COMPOSITING_MODE=1`); container smoke and E2E always set both                                                                                                                          |
| WebKit dispatches the IME-committing keydown after `compositionend` with `isComposing === false` (WebKit bug 165004 / 311717; the fix was reverted)            | the three-signal IME guard above, so Enter commits a candidate instead of sending                                                                                                                                                                                   |
| Tauri's injected zoom script (macOS/Linux, `zoomHotkeysEnabled`) and WebView2's zoom control would zoom behind the app's back (double zoom, Ctrl/Cmd+wheel)    | `zoomHotkeysEnabled: false`; the app's ZoomController owns Mod+= / Mod+- / Mod+0 in Tauri and listens on `document` so a handled chord never reaches `window`                                                                                                       |
| WebView2 browser accelerator keys (F5/Ctrl+R reload, Ctrl+P, Ctrl+F, DevTools, Ctrl±) in a desktop app                                                         | disabled in Windows release builds (`src-tauri/src/windows_webview.rs`); debug builds keep them                                                                                                                                                                     |
| CSP does not reliably cover requests made by workers in every webview (a worker gets its policy from its own script response, which Tauri does not set)        | workers delete their network APIs (`fetch`, `XMLHttpRequest`, `WebSocket`, `EventSource`, `importScripts`) at start; api.worker keeps `fetch` only in http mode                                                                                                     |
| `tauri dev` loads the dev server URL and applies **no** CSP                                                                                                    | CSP is verified only on built apps: Playwright against the `--mode e2e` build with real headers, and the native `app-ready` line (`csp_violations=0`)                                                                                                               |
| React 19 hoists `<meta>`, `<link>` and `<title>` rendered anywhere into `<head>`                                                                               | the markdown adapter never renders them (unknown tags become text)                                                                                                                                                                                                  |

Native packaging issues (EPEL WebKitGTK versions, the GNOME 51 runtime's end of life, Windows E2E waiting for the
WebdriverIO 1.5.0 set) are tracked in [native-builds.md](native-builds.md) and the backlog.
