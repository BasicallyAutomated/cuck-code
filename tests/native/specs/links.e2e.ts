/**
 * Links that open a new window: a click on an `<a target="_blank">`. WebKitGTK never hands an anchor's own
 * new-window request to Tauri's `on_new_window`, so the adapter routes every activation of such an anchor through
 * `openExternal` (src/platform/tauri/links.ts): the frontend allowlist refuses early, and an allowed URL goes on
 * as `window.open(…, 'noopener,noreferrer')` → Rust's `on_new_window` → `is_external_allowed` → the OS opener
 * (src-tauri/src/navigation.rs). This spec walks that path the way a user does — by clicking a link — where the
 * launch spec calls `window.open` directly. The links are injected (the app renders no external link of its own
 * on a fixed page), styled through the CSSOM so the production CSP sees no inline style attribute.
 *
 * The click is real on Linux (XTest under Xvfb: a trusted user gesture through GTK and WebKit) and synthesized
 * elsewhere (`element.click()`, the embedded WebDriver's only input on macOS and Windows).
 *
 * Refused links never leave the webview (`external.refused`, logged by the adapter). The allowed link reaches the
 * OS opener, so it runs only inside a container (docker/run.sh e2e-linux), where there is no browser to open:
 * there the opener's attempt is logged as opened or failed, either of which proves Rust allowed the URL through.
 * On a desktop (macOS/Windows runners, a workstation) it skips with that reason.
 */
import { existsSync } from 'node:fs';
import { $, browser, expect } from '@wdio/globals';
import { paths } from '../../../src/app/route-paths.ts';
import { CSP_VIOLATION_LOG_KEY } from '../../../tools/vite-plugin-brand/theme-boot.ts';
import { currentPath, logMark, openRoute, waitForLogLine, windowStates } from '../app.ts';
import { pointAtApp, realClick, realInputUnavailable } from '../real-input.ts';

const LINK_ID = 'native-e2e-blank-link';

/** True when the suite runs in a container: no desktop, so the OS opener cannot open a browser. */
const IN_CONTAINER = process.platform === 'linux' && (existsSync('/.dockerenv') || existsSync('/run/.containerenv'));

/** The adapter's refusal (src/platform/tauri/adapter.ts), as plugin-log writes a webview line. */
const REFUSED_IN_WEBVIEW = /\]\[WARN\] external\.refused$/;

/** Puts one `target="_blank"` link for `href` on top of the page (replacing the previous one). */
async function injectBlankLink(href: string): Promise<WebdriverIO.Element> {
  await browser.execute(
    (id: string, url: string) => {
      document.getElementById(id)?.remove();
      const link = document.createElement('a');
      link.id = id;
      link.href = url;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.textContent = 'Open in a new window';
      // CSSOM, not a style attribute: style-src forbids inline style attributes, not script-set properties.
      Object.assign(link.style, {
        position: 'fixed',
        insetBlockStart: '40%',
        insetInlineStart: '40%',
        zIndex: '2147483647',
        padding: '16px',
        background: 'white',
        color: 'black',
      });
      document.body.append(link);
    },
    LINK_ID,
    href,
  );
  return $(`#${LINK_ID}`).getElement();
}

/** Clicks the link the way this platform can: a real click (XTest, or Quartz on macOS) or the driver's synthesized one. */
async function clickLink(link: WebdriverIO.Element): Promise<void> {
  if (realInputUnavailable() === null) await realClick(link);
  else await link.click();
}

/** theme-boot's CSP violation log (directive, disposition, blocked URI: no content). */
async function cspViolations(): Promise<unknown[]> {
  return browser.execute((key: string) => {
    const log: unknown = Reflect.get(window, key);
    return Array.isArray(log) ? [...(log as unknown[])] : [];
  }, CSP_VIOLATION_LOG_KEY);
}

describe('native links: target="_blank"', () => {
  before(async () => {
    // A fresh document: spec files share one app process (a new WebDriver session each), and the launch spec
    // leaves its positive-control violation behind in the document it ran in.
    await openRoute('root');
    // `/` redirects in the router's loader, which may settle after the first commit that waitForBoot sees: every
    // case below compares the path before and after its click, so it must not move under them (seen on macOS).
    await browser.waitUntil(async () => (await currentPath()) === paths.home(), {
      timeout: 10_000,
      timeoutMsg: 'the app never settled on its default route',
    });
    if (realInputUnavailable() === null) await pointAtApp();
  });

  it('keeps a dangerous scheme behind target=_blank inside the app (refused before the shell)', async () => {
    const before = await currentPath();
    const mark = await logMark();
    await clickLink(await injectBlankLink('smb://example.invalid/share'));
    await waitForLogLine(REFUSED_IN_WEBVIEW, mark);
    expect(await currentPath()).toBe(before);
  });

  it('keeps a web link carrying credentials inside the app', async () => {
    const before = await currentPath();
    const mark = await logMark();
    await clickLink(await injectBlankLink('https://user:secret@example.invalid/'));
    await waitForLogLine(REFUSED_IN_WEBVIEW, mark);
    expect(await currentPath()).toBe(before);
  });

  it('never hands an app page behind target=_blank to the OS, and stays where it was', async () => {
    const before = await currentPath();
    const mark = await logMark();
    await clickLink(await injectBlankLink('/settings'));
    await waitForLogLine(REFUSED_IN_WEBVIEW, mark);
    expect(await currentPath()).toBe(before);
  });

  it('hands an allowed web link to on_new_window → is_external_allowed → the OS opener', async function () {
    if (!IN_CONTAINER) {
      console.warn('[native links] allowed-link case skipped: outside a container it would open the system browser');
      this.skip();
    }
    const before = await currentPath();
    const mark = await logMark();
    await clickLink(await injectBlankLink('https://example.invalid/docs'));
    // Rust's line, not the webview's: the request crossed into on_new_window and the guard allowed it.
    await waitForLogLine(/navigation\.external\.(opened|failed) via=new_window scheme=https\b/, mark);
    expect(await currentPath()).toBe(before);
  });

  it('opened no second window and raised no CSP violation', async () => {
    expect((await windowStates()).map((window) => window.label)).toEqual(['main']);
    expect(await cspViolations()).toEqual([]);
  });
});
