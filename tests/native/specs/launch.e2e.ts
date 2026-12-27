/**
 * Launch: the shipped shell comes up as designed on this OS's webview — one main window, titled with the
 * brand's app name, revealed (it starts hidden), the bundle booted under the production CSP with zero
 * violations, and the navigation guard keeps the webview on the app's own origin and is its only way out
 * (the webview has no IPC route to the OS opener).
 *
 * The guard is asserted through the shell's own log lines (src-tauri/src/navigation.rs), not through window
 * counts: `plugin:wdio|get_window_states` lists Tauri windows only, so a missing or broken `on_new_window`
 * would not show up there. And nothing here hands a URL to the real OS opener — on a desktop (macOS/Windows
 * runners, a workstation) that would open the system browser — so every probe uses a URL the guard refuses.
 */
import { browser, expect } from '@wdio/globals';
import { brand } from '../../e2e/brand.ts';
import {
  appOrigin,
  cspViolationCount,
  currentPath,
  logMark,
  waitForBoot,
  waitForLogLine,
  waitForTauriBridge,
  windowStates,
} from '../app.ts';

/**
 * Why `on_new_window` cannot be reached from this E2E build, or null when it can. On macOS,
 * tauri-plugin-wdio-webdriver 1.5.0 (`platform/macos.rs`) replaces the webview's WKUIDelegate with its own, which
 * answers alert/confirm/prompt only, so wry's `createWebViewWithConfiguration` — the only way `window.open`
 * reaches the shell — is gone and WebKit just returns null. Release builds keep wry's delegate (checked by hand on
 * macOS: docs/native-builds.md).
 */
const NEW_WINDOW_UNREACHABLE =
  process.platform === 'darwin'
    ? 'the E2E WebDriver plugin replaces the WKUIDelegate on macOS, so window.open never reaches on_new_window here'
    : null;

describe('native launch', () => {
  before(async () => {
    await waitForBoot();
  });

  it('shows exactly one main window, titled with the brand app name, after the first paint', async () => {
    const windows = await windowStates();
    expect(windows.map((window) => window.label)).toEqual(['main']);
    const [main] = windows;
    expect(main?.title).toBe(brand.app.name);
    expect(main?.is_visible).toBe(true);
  });

  it('serves the app from its own origin', async () => {
    expect(await appOrigin()).toMatch(/^(tauri:\/\/localhost|https?:\/\/tauri\.localhost)$/);
  });

  it('booted with zero CSP violations', async () => {
    expect(await cspViolationCount()).toBe(0);
  });

  it('cancels a navigation to a URL that may not leave the app, and keeps the document', async () => {
    const before = await currentPath();
    const mark = await logMark();
    // A web link carrying credentials: on_navigation must cancel it AND is_external_allowed must refuse it,
    // so it never reaches the opener. `.invalid` (RFC 6761) would not resolve anyway.
    await browser.execute(() => {
      window.location.href = 'https://user:secret@example.invalid/';
    });
    await waitForLogLine(/navigation\.refused via=navigation reason=not_allowed scheme=https$/, mark);
    expect(await appOrigin()).not.toContain('example.invalid');
    expect(await currentPath()).toBe(before);
  });

  it('never opens a second webview, nor hands an app page to the OS, on window.open', async function () {
    if (NEW_WINDOW_UNREACHABLE !== null) {
      // What still holds: no second webview, and nothing opened.
      const opened = await browser.execute(() => window.open('smb://example.invalid/share', '_blank') !== null);
      expect(opened).toBe(false);
      expect((await windowStates()).map((window) => window.label)).toEqual(['main']);
      console.warn(`[native launch] window.open guard skipped: ${NEW_WINDOW_UNREACHABLE}`);
      this.skip();
    }
    const mark = await logMark();
    await browser.execute(() => {
      window.open('smb://example.invalid/share', '_blank');
    });
    await waitForLogLine(/navigation\.refused via=new_window reason=not_allowed scheme=smb$/, mark);
    // An in-app target (window.open('/settings'), target=_blank on an in-app link) is the app's own origin:
    // dropped, not opened in the system browser.
    await browser.execute(() => {
      window.open('/settings', '_blank');
    });
    await waitForLogLine(/navigation\.refused via=new_window reason=app_url scheme=/, mark);
    expect((await windowStates()).map((window) => window.label)).toEqual(['main']);
  });

  it('gives the webview no IPC route to the OS opener: external URLs leave only through the guard', async () => {
    await waitForTauriBridge();
    // What matters is WHO refuses. Tauri's ACL ("opener.open_url not allowed…" in debug builds, "Command
    // plugin:opener|open_url not allowed by ACL" in release) means the webview holds no opener permission
    // at all; the opener's own scope check ("Not allowed to open url…") would mean the
    // command is reachable, and its glob scope passes mailto cc/bcc/attach and http(s) credentials that
    // navigation.rs strips or refuses. smb: is outside any scope the capability ever had, so even a
    // regression opens nothing on a desktop runner.
    const outcome = await browser.tauri.execute(({ core }) =>
      core.invoke('plugin:opener|open_url', { url: 'smb://example.invalid/share' }).then(
        () => 'opened',
        (error: unknown) => String(error),
      ),
    );
    expect(outcome).not.toBe('opened');
    expect(outcome).not.toContain('Not allowed to open url');
    expect(outcome).toMatch(/\bopen_url not allowed\b/);
  });

  it("themes scrollbars on this webview's path: scrollbar-color, or the brand's legacy strategy", async () => {
    // The legacy `::-webkit-scrollbar` rules (packages/ui/src/styles/scrollbars.css) are the path of WebKitGTK < 2.52.3
    // (the ubuntu:22.04 .deb floor) and Safari < 26.2; no browser engine in the e2e suite takes it, so this
    // is where it is checked. Engines evaluate stylesheet @supports natively: read the rule from the CSSOM.
    const probe = await browser.execute(() => {
      const legacyConditions: string[] = [];
      const visit = (rules: CSSRuleList): void => {
        for (const rule of rules) {
          if (rule instanceof CSSSupportsRule && /^not\s*\(\s*scrollbar-color\b/.test(rule.conditionText)) {
            legacyConditions.push(rule.conditionText);
          }
          if ('cssRules' in rule) visit((rule as CSSGroupingRule).cssRules);
        }
      };
      for (const sheet of document.styleSheets) visit(sheet.cssRules);
      const color = (value: string): string => {
        const element = document.createElement('div');
        document.body.append(element);
        element.style.color = value;
        const resolved = getComputedStyle(element).color;
        element.remove();
        return resolved;
      };
      return {
        standard: CSS.supports('scrollbar-color: auto'),
        strategy: document.documentElement.dataset['scrollbars'] ?? null,
        legacyConditions,
        legacyApplies: legacyConditions.map((condition) => CSS.supports(condition)),
        rootColor: getComputedStyle(document.documentElement).getPropertyValue('scrollbar-color'),
        tokens: `${color('var(--color-scrollbar-thumb)')} ${color('var(--color-scrollbar-track)')}`,
      };
    });
    expect(probe.strategy).toBe(brand.scrollbar.legacyStrategy);
    expect(probe.legacyConditions.length).toBeGreaterThan(0);
    if (probe.standard) {
      expect(probe.legacyApplies).not.toContain(true);
      expect(probe.rootColor).toBe(probe.tokens);
    } else {
      // The legacy rules apply here, under the brand's strategy (data-scrollbars selects them).
      expect(probe.legacyApplies).not.toContain(false);
    }
  });

  // Last: it leaves a violation behind in this document. Spec files share one app process (a new WebDriver
  // session each), so a later spec that counts violations starts from a fresh document (a full page load).
  it('counts a CSP violation when one happens — the positive control for every zero check', async () => {
    const before = await cspViolationCount();
    expect(before).not.toBeNull();
    await browser.execute(() => {
      // style-src 'self' forbids inline style attributes; parsing this one is a style-src-attr violation.
      const probe = document.createElement('div');
      probe.setAttribute('style', 'display: none');
      document.body.append(probe);
      probe.remove();
    });
    await browser.waitUntil(async () => ((await cspViolationCount()) ?? 0) > (before ?? 0), {
      timeout: 5_000,
      timeoutMsg: "the inline-style violation never reached theme-boot's collector",
    });
  });
});
