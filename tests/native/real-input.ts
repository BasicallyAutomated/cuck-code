/**
 * Real input for native specs: trusted OS-level events, through a small helper with one CLI per platform —
 *  - Linux: X11 XTest under Xvfb, tests/native/xtest/xt.c (built by docker/lib/builder.sh e2e_linux, which passes
 *    its path as NATIVE_XTEST). Required there: a missing helper fails the run.
 *  - macOS: Quartz events at the HID tap, tests/native/quartz/qe.c, passed as NATIVE_QUARTZ. Opt-in: posting needs
 *    the Accessibility permission for the process running the suite, which a stock machine or CI runner has not
 *    granted, so without NATIVE_QUARTZ the specs that need it skip with that reason (docs/native-builds.md).
 *
 * Why: the embedded WebDriver (tauri-plugin-wdio-webdriver) only synthesizes input in JavaScript.
 * `element.click()` runs `el.click()` and THEN `el.focus()`, the reverse of a pointer, so a focus check after it
 * sees the driver's focus, not the app's; `browser.keys()` dispatches untrusted KeyboardEvents with no default
 * action, so Tab never moves focus and Enter never activates a button. XTest and Quartz events are trusted and
 * take the user's path through GTK/WebKitGTK or AppKit/WKWebView. On Windows the specs that need them skip.
 */
import { execFileSync } from 'node:child_process';
import { browser } from '@wdio/globals';

interface ScreenRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** The app window: where its webview content starts on screen, and the title bar above it (macOS). */
interface AppWindow extends ScreenRect {
  /** Height of the frame above the content: the title bar on macOS, 0 on X (geometry is the client area). */
  readonly titleBar: number;
}

const helper =
  process.platform === 'darwin' ? (process.env['NATIVE_QUARTZ'] ?? '') : (process.env['NATIVE_XTEST'] ?? '');

/**
 * Why real input is unavailable here, or `null` when it is. On Linux the helper is required: the suite runs
 * through docker/run.sh e2e-linux, which always builds it, so a missing one is a broken setup, not a skip.
 */
export function realInputUnavailable(): string | null {
  if (process.platform === 'darwin') {
    return helper === ''
      ? 'real input on macOS needs tests/native/quartz/qe.c built and passed as NATIVE_QUARTZ, with the Accessibility permission granted (docs/native-builds.md)'
      : null;
  }
  if (process.platform !== 'linux') {
    return `real input needs XTest (Linux) or Quartz events (macOS); on ${process.platform} the embedded WebDriver only synthesizes events`;
  }
  if (helper === '') {
    throw new Error('NATIVE_XTEST is not set: run the native suite through docker/run.sh e2e-linux (it builds xt.c)');
  }
  return null;
}

export function run(...args: string[]): string {
  return execFileSync(helper, args, { encoding: 'utf8', timeout: 10_000 });
}

/**
 * The app's top-level window. X reports the client area in device pixels: the one viewable window the size of
 * the webview's viewport. Quartz reports the whole frame in points: the one normal window as wide as the
 * viewport and taller by no more than a title bar.
 */
export async function appWindow(): Promise<AppWindow> {
  const viewport = await browser.execute(() => ({
    width: window.innerWidth,
    height: window.innerHeight,
    scale: window.devicePixelRatio,
  }));
  const windows = run('windows')
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) => {
      const [, width = NaN, height = NaN, x = NaN, y = NaN] = line.trim().split(/\s+/).map(Number);
      return { x, y, width, height };
    });
  const darwin = process.platform === 'darwin';
  const matches = darwin
    ? windows.filter(
        (win) => win.width === viewport.width && win.height >= viewport.height && win.height - viewport.height < 100,
      )
    : windows.filter(
        (win) =>
          win.width === Math.round(viewport.width * viewport.scale) &&
          win.height === Math.round(viewport.height * viewport.scale),
      );
  const [only] = matches;
  if (matches.length !== 1 || only === undefined) {
    throw new Error(
      `cannot tell the app window (viewport ${JSON.stringify(viewport)}) among ${JSON.stringify(windows)}`,
    );
  }
  const titleBar = darwin ? only.height - viewport.height : 0;
  return { x: only.x, y: only.y + titleBar, width: only.width, height: only.height - titleBar, titleBar };
}

/**
 * Makes the app window receive key events. X without a window manager sends them to the window under the
 * pointer, so the pointer moves into it. macOS sends them to the active app's key window, so the title bar is
 * clicked (activating the app without touching the page).
 */
export async function pointAtApp(): Promise<void> {
  const win = await appWindow();
  const centreX = String(win.x + Math.round(win.width / 2));
  if (win.titleBar > 0) run('click', centreX, String(win.y - Math.round(win.titleBar / 2)));
  else run('move', centreX, String(win.y + Math.round(win.height / 2)));
}

/** A real left click at the centre of `element` (scrolled into view; it must be the element hit there). */
export async function realClick(element: WebdriverIO.Element): Promise<void> {
  const win = await appWindow();
  const point = await browser.execute((target: HTMLElement) => {
    target.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
    const rect = target.getBoundingClientRect();
    const x = rect.left + rect.width / 2;
    const y = rect.top + rect.height / 2;
    const hit = document.elementFromPoint(x, y);
    return { x, y, hits: hit !== null && target.contains(hit) };
  }, element);
  if (!point.hits) throw new Error('realClick: something else is on top of the element at its centre');
  run('click', String(win.x + Math.round(point.x)), String(win.y + Math.round(point.y)));
}

/** A real key press: an X keysym name (`Tab`, `Return`), optionally `shift+` (the macOS helper maps the same names). */
export function realKey(keysym: string): void {
  run('key', keysym);
}
