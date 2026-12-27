/**
 * Helpers for native specs. Everything that runs inside the webview goes through `browser.execute` with
 * self-contained functions (they are serialized), arguments passed explicitly.
 *
 * The embedded WebDriver synthesizes input in JavaScript (docs/native-builds.md, "Synthetic input"):
 *  - `element.click()` runs `el.click()` and THEN `el.focus()`. A focus check after it sees the driver's focus,
 *    not the app's — and when the app has already moved focus elsewhere, the driver pulls it back. Click with
 *    `clickLikePointer` wherever focus is asserted afterwards.
 *  - `browser.keys()` sends untrusted KeyboardEvents: the app's own key handlers see them, but there is no
 *    default action (Tab does not move focus, Enter does not activate a button). Tab order and keyboard
 *    activation are tested with real input (./real-input.ts, Linux).
 */
import { readFile, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { $, $$, browser } from '@wdio/globals';
import { brandNames } from '../../scripts/lib/brand-names.ts';
import { scenarioUrl, type RouteTarget, type ScenarioInput } from '../harness/scenario.ts';
import { APP_ROOT_ID, CSP_VIOLATION_LOG_KEY } from '../../tools/vite-plugin-brand/theme-boot.ts';
import { brand } from '../e2e/brand.ts';
import { e2eIdentity } from './e2e-identity.ts';

/** What `plugin:wdio|get_window_states` returns (Rust struct, snake_case). */
export interface NativeWindowState {
  readonly label: string;
  readonly title: string;
  readonly is_visible: boolean;
  readonly is_focused: boolean;
}

/**
 * The app's own origin as the webview sees it: `tauri://localhost` (macOS/Linux) or
 * `http://tauri.localhost` (Windows). Built by hand: WHATWG `URL.origin` is "null" for custom schemes.
 */
export async function appOrigin(): Promise<string> {
  const current = new URL(await browser.getUrl());
  return `${current.protocol}//${current.host}`;
}

/** Waits until the app has committed its first render and did not fall back to the boot-error page. */
export async function waitForBoot(): Promise<void> {
  await browser.waitUntil(
    () =>
      browser.execute((rootId: string) => {
        const root = document.getElementById(rootId);
        return root?.firstElementChild != null && !document.documentElement.hasAttribute('data-boot-error');
      }, APP_ROOT_ID),
    { timeout: 30_000, timeoutMsg: 'the app never committed its first render (or showed the boot-error page)' },
  );
}

/** Set on a document before `openRoute` leaves it: its absence proves the new document has replaced it. */
const LEAVING_DOCUMENT_KEY = '__nativeE2eLeavingDocument';

/**
 * Full page load of a route (optionally with a `?mock=` scenario and other dev-surface params such as `settings` or
 * `localMode` — the E2E build has dev surfaces).
 *
 * The embedded WebDriver's navigate only assigns `location.href` and returns (tauri-plugin-wdio-webdriver 1.5.0,
 * `platform/executor.rs`): the old document stays for a moment, on WebView2 long enough for `waitForBoot` and
 * the next element lookups to land in it (then the elements go stale). So the old document is marked first, and
 * the wait is for a document without the mark that has booted.
 */
export async function openRoute(
  target: RouteTarget,
  scenario?: ScenarioInput,
  extraParams: Readonly<Record<string, string>> = {},
): Promise<void> {
  await browser.execute((key: string) => {
    Reflect.set(window, key, true);
  }, LEAVING_DOCUMENT_KEY);
  await browser.url(`${await appOrigin()}${scenarioUrl(target, scenario, extraParams)}`);
  await browser.waitUntil(
    () =>
      browser.execute(
        (key: string) => document.readyState !== 'loading' && !Reflect.has(window, key),
        LEAVING_DOCUMENT_KEY,
      ),
    { timeout: 30_000, timeoutMsg: 'the route never replaced the previous document' },
  );
  await waitForBoot();
}

/** The current path (no origin, no query). */
export async function currentPath(): Promise<string> {
  return new URL(await browser.getUrl()).pathname;
}

/**
 * A click in a pointer's order: focus first (a pointerdown focuses the button), then the click, so focus
 * afterwards is wherever the app's click handler put it. Not `element.click()` (see the header).
 */
export async function clickLikePointer(element: WebdriverIO.Element): Promise<void> {
  await browser.execute((target: HTMLElement) => {
    target.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
    target.focus();
    target.click();
  }, element);
}

/** XPath string literal for `text` (copy may contain either quote). */
function xpathLiteral(text: string): string {
  if (!text.includes("'")) return `'${text}'`;
  if (!text.includes('"')) return `"${text}"`;
  return `concat('${text.split("'").join(`', "'", '`)}')`;
}

/**
 * The first displayed button whose accessible name — its aria-label, else its text — is `name`. Names repeat across a
 * page (several sections have a "Save"): pass `within`, a CSS selector of the section, to look only inside it.
 */
export async function buttonNamed(name: string, within?: string): Promise<WebdriverIO.Element> {
  const literal = xpathLiteral(name);
  const predicate = `button[@aria-label=${literal} or (not(@aria-label) and normalize-space(.)=${literal})]`;
  const candidates =
    within === undefined
      ? await $$(`//${predicate}`).getElements()
      : await $(within).$$(`.//${predicate}`).getElements();
  for (const candidate of candidates) {
    if (await candidate.isDisplayed()) return candidate;
  }
  throw new Error(`no displayed button named "${name}"${within === undefined ? '' : ` in ${within}`}`);
}

/** The focused element as `tag[name|data-ui]` (`body` / `null` when nothing is). Names are aria-label or text. */
export async function activeElement(): Promise<string> {
  return browser.execute(() => {
    const active = document.activeElement;
    if (active === null) return 'null';
    if (active === document.body) return 'body';
    const name = active.getAttribute('aria-label') ?? active.textContent.trim().slice(0, 40);
    return `${active.tagName.toLowerCase()}[${name}|${active.getAttribute('data-ui') ?? ''}]`;
  });
}

/** Waits for the @wdio/tauri-plugin bridge, installed after app-ready (src/platform/tauri/e2e.ts). */
export async function waitForTauriBridge(): Promise<void> {
  await browser.waitUntil(
    () =>
      browser.execute(() => {
        const bridge = (window as unknown as { wdioTauri?: { execute?: unknown } }).wdioTauri;
        return typeof bridge?.execute === 'function';
      }),
    { timeout: 30_000, timeoutMsg: 'window.wdioTauri never appeared (was the app built with VITE_E2E=true?)' },
  );
}

/** Native window states straight from Rust (title and visibility are not visible to the DOM). */
export async function windowStates(): Promise<readonly NativeWindowState[]> {
  await waitForTauriBridge();
  const states: unknown = await browser.tauri.execute(({ core }) => core.invoke('plugin:wdio|get_window_states'));
  if (!Array.isArray(states)) throw new Error('plugin:wdio|get_window_states returned no list');
  return states as NativeWindowState[];
}

/** Length of theme-boot's early CSP violation log (null when the collector is missing). */
export async function cspViolationCount(): Promise<number | null> {
  return browser.execute((key: string) => {
    const log: unknown = Reflect.get(window, key);
    return Array.isArray(log) ? log.length : null;
  }, CSP_VIOLATION_LOG_KEY);
}

// ── the app's own log ─────────────────────────────────────────────────────────────────────────────────
// Rust-side decisions (the navigation guard) are only visible in the log. The suite runs on the same machine
// as the app, so it reads tauri-plugin-log's LogDir file directly: `@wdio/tauri-service` forwards backend
// logs to the WDIO logger only, with no API for a spec to query them.

/** `app_log_dir()` for an identifier, as Tauri resolves it on each OS (the E2E build has its own identifier). */
function appLogDir(identifier: string): string {
  const home = os.homedir();
  switch (process.platform) {
    case 'darwin':
      return path.join(home, 'Library', 'Logs', identifier);
    case 'win32':
      return path.join(process.env['LOCALAPPDATA'] ?? path.join(home, 'AppData', 'Local'), identifier, 'logs');
    default: {
      // XDG Base Directory: an empty XDG_DATA_HOME counts as unset.
      const dataHome = process.env['XDG_DATA_HOME'];
      if (dataHome !== undefined && dataHome !== '') return path.join(dataHome, identifier, 'logs');
      return path.join(home, '.local', 'share', identifier, 'logs');
    }
  }
}

/** The E2E app's log file: `<log dir>/<productName>.log` (src-tauri/src/lib.rs, LogDir with no file name). */
export function appLogFile(): string {
  const names = brandNames(brand);
  const identity = e2eIdentity(names.identifier, names.appName);
  return path.join(appLogDir(identity.identifier), `${identity.productName}.log`);
}

/** Where the log ends now. The file outlives app sessions, so a test only reads what was logged after this. */
export async function logMark(): Promise<number> {
  try {
    return (await stat(appLogFile())).size;
  } catch {
    return 0;
  }
}

async function logLinesSince(mark: number): Promise<string[]> {
  let content: Buffer;
  try {
    content = await readFile(appLogFile());
  } catch {
    return [];
  }
  // Smaller than the mark: the file rotated (1 MiB cap) in between, so all of it is new.
  return content
    .subarray(content.length >= mark ? mark : 0)
    .toString('utf8')
    .split(/\r?\n/);
}

/** Waits for a line matching `pattern` (no `g` flag) logged after `mark`, and returns it. */
export async function waitForLogLine(pattern: RegExp, mark: number, timeoutMs = 10_000): Promise<string> {
  let match: string | undefined;
  await browser.waitUntil(
    async () => {
      match = (await logLinesSince(mark)).find((line) => pattern.test(line));
      return match !== undefined;
    },
    { timeout: timeoutMs, timeoutMsg: `no line matching ${String(pattern)} in ${appLogFile()}` },
  );
  return match ?? '';
}
