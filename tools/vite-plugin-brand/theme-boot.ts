/**
 * theme-boot: a generated CLASSIC script (no imports, no modules) loaded synchronously from <head> before
 * any stylesheet, so the first paint already has the right theme and layout. External file, never
 * inline: one CSP (`script-src 'self'`) serves web and Tauri.
 *
 * Contract with the runtime:
 *  - Theme preference lives in localStorage[STORAGE_KEYS.theme] as 'system' | 'light' | 'dark' (a raw
 *    string; a JSON-encoded string is tolerated). Only an explicit 'light'/'dark' sets html[data-theme];
 *    'system' or anything else leaves it unset so `color-scheme: light dark` follows the OS. Explicit
 *    themes also rewrite both theme-color metas so browser chrome matches.
 *  - html[data-layout] = 'compact' | 'medium' | 'expanded' via `layoutQueries()` at the root's text scale
 *    (its computed font size over 16 px) — identical semantics to the runtime LayoutController
 *    (src/lib/layout.ts): width < medium → compact; medium ≤ width < expanded → medium; width ≥ expanded →
 *    expanded, every breakpoint multiplied by the text scale.
 *  - Boot failure: html[data-boot-error] reveals the static #app-boot-error block (also unhidden by CSS; the
 *    JS removal of `hidden` survives resets that force `[hidden] { display: none !important }`). main.tsx sets
 *    it when main() rejects. main() cannot see a module that fails to fetch (error on the <script>), fails
 *    to parse on an engine below the floor, or throws while its imports evaluate (both ErrorEvents on
 *    window), so until the app's first commit (#root gains an element) this script also flags uncaught
 *    same-document errors, unhandled rejections, and a watchdog timeout after `load`. A flag raised here
 *    is withdrawn if the app commits anyway; after the first commit, runtime errors are the app's to handle.
 *  - CSP: window[CSP_VIOLATION_LOG_KEY] is a capped array of every `securitypolicyviolation` the document
 *    sees from the start (this script runs before any resource that could be blocked). The native app-ready
 *    smoke line reports its length; nothing else is ever done with it.
 */
import { PERSONALIZE_ATTRIBUTES, TEXT_SIZES } from '../../config/personalize.ts';
import { STORAGE_KEYS } from '../../config/storage-keys.ts';
import type { BrandConfig } from '../../brand/types.ts';
import { mustParseColor, toHex } from './color.ts';
import { BOOT_ERROR_ID } from './tokens.ts';

/** The element main.tsx renders into (index.html); its first child element marks the first commit. */
export const APP_ROOT_ID = 'root';
/** How long after `load` an app that has not committed counts as failed (a silent hang or unsupported engine). */
export const BOOT_WATCHDOG_MS = 10_000;
/**
 * Window property holding the early CSP violation log: an array of `{ directive, disposition, blockedURI }`
 * that theme-boot fills from the first byte of the document on, in EVERY build (production included).
 * The native `app-ready` line (src/platform/tauri/app-ready.ts, which keeps its own copy of this name)
 * reports its length, so a shipped artifact proves it ran with zero violations. Dev surfaces have a richer
 * collector of their own (src/dev/probes.ts). Violations inside workers fire on the worker's global scope
 * and are not seen here.
 */
export const CSP_VIOLATION_LOG_KEY = '__appCspViolations';
/** Cap, so a violation loop cannot grow memory without bound; the count saturates here. */
export const CSP_VIOLATION_LOG_MAX = 200;

export interface LayoutQueries {
  /** Matches medium and up. */
  readonly medium: string;
  /** Matches expanded and up. */
  readonly expanded: string;
}

/** The CSS default font size the breakpoints are written for (src/lib/layout.ts › DEFAULT_ROOT_FONT_PX). */
const DEFAULT_ROOT_FONT_PX = 16;

/** The two min-width media queries both theme-boot and LayoutController use, at a text scale (1 = 100%). */
export function layoutQueries(breakpoints: BrandConfig['breakpoints'], scale = 1): LayoutQueries {
  const px = (value: number): string => String(Math.round(value * scale * 100) / 100);
  return {
    medium: `(min-width: ${px(breakpoints.medium)}px)`,
    expanded: `(min-width: ${px(breakpoints.expanded)}px)`,
  };
}

/**
 * What theme-boot applies of the person's personalisation (config/personalize.ts), decided at build time from the
 * capability switches: a switched-off part's stored choice is ignored.
 */
export interface ThemeBootPersonalize {
  /** `personalize.accessibility`: motion, contrast, text size, links and focus choices. */
  readonly accessibility: boolean;
  /** `personalize.readingFont` (and a brand reading font). */
  readonly readingFont: boolean;
  /** The selectable variants (`personalize.themes`) with their page colours; empty: the main brand only. */
  readonly themes: readonly { readonly id: string; readonly bg: { readonly light: string; readonly dark: string } }[];
}

const NO_PERSONALIZE: ThemeBootPersonalize = { accessibility: false, readingFont: false, themes: [] };

export function generateThemeBoot(
  brand: BrandConfig,
  personalize: ThemeBootPersonalize = NO_PERSONALIZE,
  keys: { readonly theme: string; readonly personalize: string } = STORAGE_KEYS,
): string {
  const themeColor = {
    light: toHex(mustParseColor(brand.color.bg.light)),
    dark: toHex(mustParseColor(brand.color.bg.dark)),
  };
  const themeColors = Object.fromEntries(personalize.themes.map((theme) => [theme.id, theme.bg]));
  const textSizes = TEXT_SIZES.map((step) => step.id);
  const json = (value: unknown): string => JSON.stringify(value);
  return `/* GENERATED by tools/vite-plugin-brand (theme-boot). Classic pre-paint script; do not edit. */
(function () {
  'use strict';
  var root = document.documentElement;
  var THEME_KEY = ${json(keys.theme)};
  var THEME_COLOR = ${json(themeColor)};
  var MEDIUM_PX = ${json(brand.breakpoints.medium)};
  var EXPANDED_PX = ${json(brand.breakpoints.expanded)};
  var ROOT_FONT_PX = ${json(DEFAULT_ROOT_FONT_PX)};
  var BOOT_ERROR_ID = ${json(BOOT_ERROR_ID)};
  var APP_ROOT_ID = ${json(APP_ROOT_ID)};
  var BOOT_WATCHDOG_MS = ${json(BOOT_WATCHDOG_MS)};
  var CSP_LOG_KEY = ${json(CSP_VIOLATION_LOG_KEY)};
  var CSP_LOG_MAX = ${json(CSP_VIOLATION_LOG_MAX)};
  var PERSONALIZE_KEY = ${json(keys.personalize)};
  var ATTR = ${json(PERSONALIZE_ATTRIBUTES)};
  var A11Y = ${json(personalize.accessibility)};
  var READING_FONT = ${json(personalize.readingFont)};
  var TEXT_SIZES = ${json(textSizes)};
  var THEME_COLORS = ${json(themeColors)};

  // First, before any stylesheet or module can be blocked: the content-free CSP violation log the native
  // app-ready line reports. Capture phase on the document, so no listener below can hide an event.
  var cspLog = [];
  try {
    Object.defineProperty(window, CSP_LOG_KEY, { value: cspLog, configurable: false, enumerable: false, writable: false });
  } catch (error) {
    cspLog = null;
  }
  if (cspLog) {
    document.addEventListener(
      'securitypolicyviolation',
      function (event) {
        if (cspLog.length >= CSP_LOG_MAX) return;
        cspLog.push({
          directive: event.effectiveDirective || event.violatedDirective,
          disposition: event.disposition,
          blockedURI: event.blockedURI
        });
      },
      true
    );
  }

  var theme = null;
  try {
    theme = window.localStorage.getItem(THEME_KEY);
    if (theme !== null && theme.charAt(0) === '"') theme = JSON.parse(theme);
  } catch (error) {
    theme = null;
  }

  // Personalisation (config/personalize.ts): raw JSON; anything unreadable is the defaults.
  var prefs = null;
  try {
    prefs = JSON.parse(window.localStorage.getItem(PERSONALIZE_KEY) || 'null');
  } catch (error) {
    prefs = null;
  }
  if (typeof prefs !== 'object' || prefs === null) prefs = {};
  function osMatches(query) {
    try {
      return window.matchMedia(query).matches;
    } catch (error) {
      return false;
    }
  }
  // Motion is always resolved (the choice, else the OS), so CSS reads one attribute.
  var motion = A11Y ? prefs.motion : 'system';
  var reduce = motion === 'reduce' ? true : motion === 'full' ? false : osMatches('(prefers-reduced-motion: reduce)');
  root.setAttribute(ATTR.motion, String(reduce));
  if (A11Y) {
    var contrast = prefs.contrast;
    var more = contrast === 'more' ? true : contrast === 'standard' ? false : osMatches('(prefers-contrast: more)');
    root.setAttribute(ATTR.contrast, String(more));
    if (TEXT_SIZES.indexOf(prefs.textSize) > 0) root.setAttribute(ATTR.textSize, prefs.textSize);
    if (prefs.underlineLinks === true) root.setAttribute(ATTR.underlineLinks, 'true');
    if (prefs.focusEmphasis === true) root.setAttribute(ATTR.focusEmphasis, 'true');
    if (READING_FONT && prefs.font === 'reading') root.setAttribute(ATTR.font, 'reading');
  }
  var pageColor = THEME_COLOR;
  if (typeof prefs.theme === 'string' && Object.prototype.hasOwnProperty.call(THEME_COLORS, prefs.theme)) {
    root.setAttribute(ATTR.theme, prefs.theme);
    pageColor = THEME_COLORS[prefs.theme];
  }

  var metas = document.querySelectorAll('meta[name="theme-color"]');
  if (theme === 'light' || theme === 'dark') root.setAttribute('data-theme', theme);
  if (theme === 'light' || theme === 'dark' || pageColor !== THEME_COLOR) {
    for (var i = 0; i < metas.length; i++) {
      var scheme = theme === 'light' || theme === 'dark' ? theme : (metas[i].getAttribute('media') || '').indexOf('dark') >= 0 ? 'dark' : 'light';
      metas[i].setAttribute('content', pageColor[scheme]);
    }
  }

  try {
    // Breakpoints scale with the root's text size, exactly like layoutQueries() (two decimals).
    var size = parseFloat(window.getComputedStyle(root).fontSize);
    var scale = size > 0 ? size / ROOT_FONT_PX : 1;
    var minWidth = function (px) {
      return '(min-width: ' + String(Math.round(px * scale * 100) / 100) + 'px)';
    };
    var layout = window.matchMedia(minWidth(EXPANDED_PX)).matches
      ? 'expanded'
      : window.matchMedia(minWidth(MEDIUM_PX)).matches
        ? 'medium'
        : 'compact';
    root.setAttribute('data-layout', layout);
  } catch (error) {
    root.setAttribute('data-layout', 'compact');
  }

  var BOOT_ATTR = 'data-boot-error';
  var started = false;
  var raisedHere = false;

  function syncBootError() {
    var block = document.getElementById(BOOT_ERROR_ID);
    if (!block) return;
    if (root.hasAttribute(BOOT_ATTR)) block.removeAttribute('hidden');
    else block.setAttribute('hidden', '');
  }
  if (typeof MutationObserver === 'function') {
    new MutationObserver(syncBootError).observe(root, { attributes: true, attributeFilter: [BOOT_ATTR] });
  }
  document.addEventListener('DOMContentLoaded', syncBootError);

  function raise() {
    if (started || root.hasAttribute(BOOT_ATTR)) return;
    raisedHere = true;
    root.setAttribute(BOOT_ATTR, 'true');
  }
  var DOCUMENT_BASE = location.protocol + '//' + location.host + '/';
  window.addEventListener(
    'error',
    function (event) {
      if (started) return;
      var target = event.target;
      if (target && target !== window && target.nodeType === 1) {
        // A failed fetch fires on the element (seen here in the capture phase); only a module script is fatal.
        if (target.tagName === 'SCRIPT' && target.type === 'module') raise();
        return;
      }
      // Parse and evaluation errors of our own modules; errors from other origins (extensions) are not ours.
      if (typeof event.filename === 'string' && event.filename.indexOf(DOCUMENT_BASE) === 0) raise();
    },
    true
  );
  window.addEventListener('unhandledrejection', raise);
  window.addEventListener('load', function () {
    window.setTimeout(raise, BOOT_WATCHDOG_MS);
  });

  function markStarted() {
    started = true;
    if (raisedHere) {
      raisedHere = false;
      root.removeAttribute(BOOT_ATTR);
    }
  }
  function watchAppRoot() {
    var app = document.getElementById(APP_ROOT_ID);
    if (!app) return;
    if (app.firstElementChild) {
      markStarted();
      return;
    }
    if (typeof MutationObserver !== 'function') return;
    var observer = new MutationObserver(function () {
      if (!app.firstElementChild) return;
      observer.disconnect();
      markStarted();
    });
    observer.observe(app, { childList: true });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', watchAppRoot);
  else watchAppRoot();
})();
`;
}
