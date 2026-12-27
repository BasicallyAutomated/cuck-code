/**
 * Tauri platform adapter — together with app-ready.ts/e2e.ts the ONLY code that imports @tauri-apps/*
 * (lint-enforced). Loaded by src/platform/index.ts through a dynamic import that exists only in Tauri builds,
 * so the web bundle never contains it.
 *
 * It extends the web adapter: inside the webview, clipboard, media queries and storage behave like a
 * browser's. What changes is the native surface, each call backed by one explicit capability
 * (src-tauri/capabilities): window show/focus/theme, app theme, webview zoom and log.
 *
 * External URLs need no capability: `openExternal` asks for a new window, which Rust's `on_new_window`
 * guard (src-tauri/src/navigation.rs `is_external_allowed`) checks and hands to the OS opener itself. That
 * guard is the boundary; the allowlist here mirrors it and refuses early. External anchors (LinkBase's
 * `target="_blank"`) take the same path: ./links.ts routes their activations to `openExternal`, because
 * WebKitGTK never hands an anchor's new-window request to `on_new_window`.
 */
import { createErrorReportSink } from '../error-report.ts';
import { setTheme } from '@tauri-apps/api/app';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { error as logError, info as logInfo, warn as logWarn } from '@tauri-apps/plugin-log';
import type {
  OsName,
  Platform,
  PlatformLocalEngine,
  PlatformLocalTools,
  PlatformNotifications,
  PlatformUpdates,
} from '../types.ts';
import { toAllowedExternalUrl } from '../../lib/external-url.ts';
import { createWebPlatform, formatLogLine } from '../web.ts';
import { createNativeDeepLinks } from './deep-links.ts';
import { installFileDrop } from './file-drop.ts';
import { routeNewWindowLinks } from './links.ts';

const LOG_SINKS = { info: logInfo, warn: logWarn, error: logError } as const;

/**
 * STUB — system notifications are not wired in the native app yet: it reports `unsupported`, so the settings
 * toggle explains they are unavailable and nothing is ever shown. (The webview's own Web Notification API is not
 * used: WebKitGTK and WKWebView do not deliver it without the host's help.)
 *
 * To make them real, add tauri-plugin-notification: the crate in src-tauri/Cargo.toml (`=` pin in lockstep with
 * the npm package, Cargo.lock regenerated under the publish-age policy with `docker/run.sh lock`, then
 * `pnpm check:crates`), `.plugin(tauri_plugin_notification::init())` in src-tauri/src/lib.rs, the
 * `notification:default` permission in src-tauri/capabilities/main.json (and its ACL snapshot test), and
 * `@tauri-apps/plugin-notification` here: `isPermissionGranted` / `requestPermission` / `sendNotification`.
 */
const NATIVE_NOTIFICATIONS_STUB: PlatformNotifications = {
  permission: () => 'unsupported',
  requestPermission: () => Promise.resolve('unsupported'),
  show: () => false,
};

/**
 * Voice recording in the native app is the webview's own (inherited from the web adapter): WebView2 and WKWebView
 * offer getUserMedia + MediaRecorder, WebKitGTK only with GStreamer's media plugins. The OS permission prompt needs,
 * on macOS, `NSMicrophoneUsageDescription` (src-tauri/Info.plist) and the `com.apple.security.device.audio-input`
 * entitlement (src-tauri/Entitlements.plist), both written by `pnpm brand:sync` while voice messages are on
 * (docs/native-builds.md › macOS); Windows and Linux need nothing extra. A refused prompt makes `start()` reject
 * and the recorder says so.
 */
/**
 * NOT OFFERED — saving files. The web adapter's download link does nothing reliable in the desktop webviews
 * (WKWebView and WebKitGTK drop blob: downloads unless the host handles them), so the native app leaves
 * `saveFile` out and the app offers Copy instead of Download (the canvas's "Download as .md" is not shown).
 * To add it: tauri-plugin-dialog (save dialog) and tauri-plugin-fs (write the chosen path) — the crates in
 * src-tauri/Cargo.toml (`=` pins in lockstep with the npm packages, Cargo.lock regenerated with
 * `docker/run.sh lock`, then `pnpm check:crates`), `.plugin(…::init())` for both in src-tauri/src/lib.rs, the
 * narrowest permissions (`dialog:allow-save`, `fs:allow-write-text-file` scoped to the chosen path) in
 * src-tauri/capabilities/main.json with its ACL snapshot test, then `saveFile` here: `save({ defaultPath: name })`
 * and `writeTextFile` / `writeFile`, resolving false when the dialog is cancelled.
 */
/**
 * PRINTING (export's print view, "Save as PDF"): WebView2 (Windows) and WebKitGTK (Linux) open their print dialog
 * from `window.print()`, so those keep the web adapter's `print`. WKWebView (macOS) ignores `window.print()`, so the
 * app there leaves `print` out and offers no PDF export. To add it: a Rust command calling the webview's native
 * print (`WebviewWindow::print`), allowed in src-tauri/capabilities/main.json, invoked here as `print`.
 */
/**
 * A page of the app itself (`/settings` behind `target="_blank"`, a full URL of this origin). Windows and Android
 * serve the app from `http://tauri.localhost`, which the scheme allowlist alone would let through to Rust (which
 * refuses it there, as `app_url`); macOS and Linux serve `tauri://localhost`, an opaque origin the scheme check
 * already refuses. Only tuple origins compare: an opaque one ("null") never matches.
 */
function isAppUrl(raw: string): boolean {
  let url: URL;
  try {
    url = new URL(raw, window.location.href);
  } catch {
    return false;
  }
  return url.origin !== 'null' && url.origin === window.location.origin;
}

/**
 * Updates of the desktop app (src-tauri/src/updates.rs, ./updates.ts), loaded on first use: an app with
 * `CAPABILITIES.lifecycle.autoUpdate` off never calls it, so the chunk is never fetched. Mobile apps update through
 * their store: no `updates` there.
 */
const DESKTOP_OS: readonly OsName[] = ['linux', 'macos', 'windows'];

function lazyUpdates(): PlatformUpdates {
  let loaded: Promise<PlatformUpdates> | undefined;
  const updates = (): Promise<PlatformUpdates> =>
    (loaded ??= import('./updates.ts').then(({ createTauriUpdates }) => createTauriUpdates()));
  return {
    check: async (channel) => (await updates()).check(channel),
    download: async (onEvent) => {
      await (await updates()).download(onEvent);
    },
    install: async () => {
      await (await updates()).install();
    },
    restart: async () => {
      await (await updates()).restart();
    },
  };
}

/**
 * Desktop local mode (src-tauri/src/local_mode.rs, ./local-tools.ts), loaded on first use: an app with
 * `CAPABILITIES.code.localMode` off never calls it, so the chunk is never fetched.
 */
function lazyLocalEngine(): PlatformLocalEngine {
  const server = async () => (await import('./remote-server.ts')).createTauriRemoteServer();
  return {
    endpoint: async () => (await import('./local-engine.ts')).localEngineEndpoint(),
    lan: async (patch) => (await import('./local-engine.ts')).lanControl(patch),
    // Where the window works: this computer, or a server (src-tauri/src/remote.rs).
    server: {
      status: async () => (await server()).status(),
      probe: async (address) => (await server()).probe(address),
      connect: async (url, fingerprint, password) => {
        await (await server()).connect(url, fingerprint, password);
      },
      disconnect: async () => {
        await (await server()).disconnect();
      },
    },
  };
}

function lazyLocalTools(): PlatformLocalTools {
  let loaded: Promise<PlatformLocalTools> | undefined;
  const tools = (): Promise<PlatformLocalTools> =>
    (loaded ??= import('./local-tools.ts').then(({ createTauriLocalTools }) => createTauriLocalTools()));
  return {
    folders: async () => (await tools()).folders(),
    grant: async (projectId, title) => (await tools()).grant(projectId, title),
    revoke: async (projectId) => {
      await (await tools()).revoke(projectId);
    },
    configure: async (projectId, settings) => (await tools()).configure(projectId, settings),
    open: async (projectId, onEvent) => (await tools()).open(projectId, onEvent),
  };
}

export function createTauriPlatform(): Platform {
  const web = createWebPlatform();
  const appWindow = getCurrentWindow();

  const log: Platform['log'] = (level, event, fields) => {
    // plugin-log forwards to the Rust logger (Stdout + LogDir targets). Logging must never throw into callers.
    LOG_SINKS[level](formatLogLine(event, fields)).catch(() => undefined);
  };

  const openExternal: Platform['openExternal'] = (url) => {
    // Same allowlist as the web adapter and Rust's guard; refused URLs never reach the webview. Rust's guard also
    // drops the app's own pages (navigation.rs `is_app_url`, reason=app_url), so the mirror does too.
    const allowed = isAppUrl(url) ? null : toAllowedExternalUrl(url);
    if (allowed === null) {
      log('warn', 'external.refused');
      return Promise.resolve(false);
    }
    // mailto included: the new-window request goes to on_new_window, which opens it from Rust (a
    // mailto navigation of this document would go through on_navigation instead). With noopener,
    // window.open always returns null, so its result says nothing about whether the URL opened.
    window.open(allowed, '_blank', 'noopener,noreferrer');
    return Promise.resolve(true);
  };

  // Once per document: external anchors open through openExternal too (see ./links.ts).
  routeNewWindowLinks(document, openExternal);
  // Linux: files dropped from a file manager reach the page's drop areas as real Files (./file-drop.ts).
  if (web.os === 'linux') {
    installFileDrop(window, {
      onError: (code) => {
        log('warn', 'file_drop.read_failed', { code });
      },
    });
  }

  // Everything the web adapter offers, except what the native app cannot do (see above).
  const { saveFile: _webDownloads, print: webPrint, ...webShared } = web;
  return {
    ...webShared,
    ...(web.os === 'macos' || webPrint === undefined ? {} : { print: webPrint }),
    kind: 'tauri',
    log,
    reportError: createErrorReportSink(log),
    openExternal,
    notifications: NATIVE_NOTIFICATIONS_STUB,
    ...(DESKTOP_OS.includes(web.os)
      ? { updates: lazyUpdates(), localTools: lazyLocalTools(), localEngine: lazyLocalEngine() }
      : {}),
    // The custom URL scheme's links (src-tauri/src/deep_links.rs; capability `reach.deepLinks` opens them).
    ...(DESKTOP_OS.includes(web.os) ? { deepLinks: createNativeDeepLinks() } : {}),

    // App-wide (`app.setTheme`, not the window's): the native title bar and every webview follow it.
    // null = follow the OS. The ThemeController decides WHEN to call this (see its Linux notes).
    async applyThemePreference(preference) {
      await setTheme(preference === 'system' ? null : preference);
    },

    async readNativeTheme() {
      return appWindow.theme();
    },

    async revealWindow() {
      // The window starts hidden (tauri.conf `visible: false`) so no unthemed frame is ever shown; Rust
      // has a 3 s failsafe in case this never runs.
      await appWindow.show();
      await appWindow.setFocus();
    },

    async setZoom(factor) {
      await getCurrentWebview().setZoom(factor);
    },
  };
}
