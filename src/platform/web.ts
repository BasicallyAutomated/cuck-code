/**
 * Web platform adapter: the default everywhere, and the base the Tauri adapter extends (a Tauri webview is
 * still a browser for clipboard, media queries and storage). Holds no Tauri code, so web builds stay free of
 * `@tauri-apps/*`.
 */
import { createErrorReportSink } from './error-report.ts';
import { createLanPage } from './lan-page.ts';
import { toAllowedExternalUrl } from '../lib/external-url.ts';
import { MAILTO_SCHEME } from '../lib/mailto.ts';
import { detectPlatform, type DetectedPlatform } from '../lib/platform-detect.ts';
import { storageGet, storageRemove, storageSet } from '../lib/storage.ts';
import type { Platform, PlatformStorage, ResolvedTheme, SaveFileRequest } from './types.ts';
import { createWebNotifications } from './web-notifications.ts';
import { createWebAudioOutput } from './web-audio.ts';
import { createWebMedia } from './web-media.ts';
import { createWebVoiceRecorder, createWebVoiceStream } from './web-voice.ts';

type LogLevel = Parameters<Platform['log']>[0];
type LogFields = Parameters<Platform['log']>[2];

const DARK_QUERY = '(prefers-color-scheme: dark)';

/** `event key=value …` — one structured, content-free line (callers never pass message text or URLs). */
export function formatLogLine(event: string, fields?: LogFields): string {
  if (!fields) return event;
  const parts = Object.entries(fields).map(([key, value]) => {
    const text = String(value);
    return `${key}=${/[\s="]/.test(text) ? JSON.stringify(text) : text}`;
  });
  return [event, ...parts].join(' ');
}

/** Clipboard fallback for non-secure contexts (plain-http dev servers, some embedded webviews). */
function copyWithExecCommand(text: string): boolean {
  const active = document.activeElement;
  const selection = document.getSelection();
  const ranges: Range[] = [];
  if (selection) for (let i = 0; i < selection.rangeCount; i++) ranges.push(selection.getRangeAt(i));

  const field = document.createElement('textarea');
  field.value = text;
  field.readOnly = true;
  // Out of sight but selectable; CSSOM writes are allowed by the CSP (unlike a style attribute in markup).
  field.style.position = 'fixed';
  field.style.insetBlockStart = '0';
  field.style.opacity = '0';
  field.style.pointerEvents = 'none';
  field.setAttribute('aria-hidden', 'true');
  document.body.append(field);
  field.select();
  let copied: boolean;
  try {
    // eslint-disable-next-line @typescript-eslint/no-deprecated -- the only clipboard write available outside secure contexts
    copied = document.execCommand('copy');
  } catch {
    copied = false;
  }
  field.remove();
  // Leave focus and selection exactly as the user had them.
  if (active instanceof HTMLElement) active.focus({ preventScroll: true });
  if (selection) {
    selection.removeAllRanges();
    for (const range of ranges) selection.addRange(range);
  }
  return copied;
}

/** How long a saved file's blob: URL lives: the download reads it after the click, at the browser's pace. */
const SAVE_URL_LIFETIME_MS = 60_000;

/**
 * Saves through the browser's downloads: a detached download link, clicked once inside the user's gesture. Nothing
 * is rendered; the browser decides where the file goes (and may ask).
 */
function saveWithDownloadLink(file: SaveFileRequest): Promise<boolean> {
  try {
    const blob = typeof file.data === 'string' ? new Blob([file.data], { type: file.type }) : file.data;
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = file.name;
    link.rel = 'noopener';
    link.click();
    window.setTimeout(() => {
      URL.revokeObjectURL(url);
    }, SAVE_URL_LIFETIME_MS);
    return Promise.resolve(true);
  } catch {
    return Promise.resolve(false);
  }
}

interface MediaQueryLike {
  readonly matches: boolean;
  addEventListener(type: 'change', listener: () => void): void;
  removeEventListener(type: 'change', listener: () => void): void;
}

export interface WebPlatformOptions {
  /** Injected for tests; defaults to the live navigator probe. */
  readonly detected?: DetectedPlatform;
  /** Injected for tests; defaults to `window.matchMedia` (absent in jsdom and some embedded contexts). */
  readonly matchMedia?: ((query: string) => MediaQueryLike) | undefined;
}

const webStorage: PlatformStorage = {
  get: storageGet,
  set: (key, value) => {
    // A refused write (quota, private mode) is not actionable here: every reader falls back to defaults.
    storageSet(key, value);
  },
  remove: storageRemove,
};

export function createWebPlatform(options: WebPlatformOptions = {}): Platform {
  const detected = options.detected ?? detectPlatform();
  const nativeMatchMedia = (window as { readonly matchMedia?: (query: string) => MediaQueryLike }).matchMedia;
  const matchMedia = 'matchMedia' in options ? options.matchMedia : nativeMatchMedia?.bind(window);
  const darkQuery = matchMedia?.(DARK_QUERY);
  const resolve = (): ResolvedTheme => (darkQuery?.matches === true ? 'dark' : 'light');

  const log: Platform['log'] = (level: LogLevel, event, fields) => {
    if (!__DEV_SURFACES__) return;
    // eslint-disable-next-line no-console -- the web adapter's log sink IS the dev console (dev/e2e builds only)
    console[level](formatLogLine(event, fields));
  };

  const voiceRecorder = createWebVoiceRecorder();
  const voiceStream = createWebVoiceStream();
  const audioOutput = createWebAudioOutput();
  const media = createWebMedia();
  const lanPage = createLanPage();
  return {
    kind: 'web',
    os: detected.os,
    formFactor: detected.formFactor,
    modKey: detected.modKey,
    finePointer: detected.finePointer,

    openExternal(url) {
      const allowed = toAllowedExternalUrl(url);
      if (allowed === null) {
        log('warn', 'external.refused');
        return Promise.resolve(false);
      }
      if (allowed.startsWith(MAILTO_SCHEME)) {
        // Hands off to the mail client without leaving a blank tab behind; the app document stays loaded.
        window.location.assign(allowed);
      } else {
        // noopener: the opened page gets no handle on this window (and window.open then returns null).
        window.open(allowed, '_blank', 'noopener,noreferrer');
      }
      return Promise.resolve(true);
    },

    copyText(text) {
      const clipboard = (navigator as { readonly clipboard?: Partial<Clipboard> }).clipboard;
      if (window.isSecureContext && typeof clipboard?.writeText === 'function') {
        // writeText must START synchronously inside the user gesture (Safari/WKWebView reject it after an
        // await), so it is called before anything else; the fallback still runs within the transient
        // activation window if the API refuses.
        return clipboard.writeText(text).then(
          () => true,
          () => copyWithExecCommand(text),
        );
      }
      return Promise.resolve(copyWithExecCommand(text));
    },

    readClipboardText() {
      const clipboard = (navigator as { readonly clipboard?: Partial<Clipboard> }).clipboard;
      if (!window.isSecureContext || typeof clipboard?.readText !== 'function') return Promise.resolve(null);
      return clipboard.readText().then(
        (text) => (text === '' ? null : text),
        () => null,
      );
    },

    systemTheme: resolve,

    subscribeSystemTheme(listener) {
      if (!darkQuery) return () => undefined;
      const onChange = (): void => {
        listener(resolve());
      };
      darkQuery.addEventListener('change', onChange);
      return () => {
        darkQuery.removeEventListener('change', onChange);
      };
    },

    // Browsers have no native chrome to sync; `color-scheme` + data-theme do everything.
    applyThemePreference: () => Promise.resolve(),
    // Nothing to reveal: the page is visible as soon as it paints.
    revealWindow: () => Promise.resolve(),
    // Browser zoom applies on the web; the app never fights it.
    setZoom: () => Promise.resolve(),
    storage: webStorage,
    notifications: createWebNotifications(),
    ...(voiceRecorder === undefined ? {} : { voiceRecorder }),
    ...(voiceStream === undefined ? {} : { voiceStream }),
    ...(audioOutput === undefined ? {} : { audioOutput }),
    ...(media === undefined ? {} : { media }),
    ...(lanPage === undefined ? {} : { lanPage }),
    saveFile: saveWithDownloadLink,
    // The browser's print dialog, whose "Save as PDF" printer makes the file (export's print view).
    print: () => {
      window.print();
    },
    log,
    reportError: createErrorReportSink(log),
  };
}
