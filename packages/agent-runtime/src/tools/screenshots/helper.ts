/**
 * The helper script `screenshot_page` ships and runs with `cmd.run` on the session's own host (a sandbox, a leased
 * machine, or a local-mode machine's sandbox; A2c.2). It is the browser core (../browser/core.ts: no npm package, a
 * headless Chromium over the DevTools protocol, the page's network through the project's egress proxy) plus a
 * one-shot main.
 *
 * It reads ONE JSON object on stdin ({ target, out, width, height, mobile, fullPage, settleMs, timeoutMs, egress }),
 * writes the PNG to `out` (inside the project) and prints { path, width, height, problems } (the page's console
 * errors, uncaught exceptions, files that did not load and requests the proxy refused). It checks the target again
 * (loopback or a project file only), because it is the last thing between the browser and the page. `egress` is the
 * project's proxy socket (null: nothing but loopback loads).
 */
import { BROWSER_CORE } from '../browser/core.ts';

/** Where the helper is written in the project: the host app's own folder (`appFolderOf` of its brand). */
export const helperPath = (appFolder: string): string => `${appFolder}/tools/screenshot_page.mjs`;

const SHOT_MAIN = String.raw`
const fail = (message) => {
  process.stderr.write(message + '\n');
  process.exit(1);
};
const input = JSON.parse(readFileSync(0, 'utf8'));
const { target, out, width, height, mobile, fullPage, settleMs, timeoutMs, scale } = input;
const root = realpathSync(process.cwd());
let resolved;
try { resolved = resolveTarget(target, root); } catch (error) { fail(error.message); }
const outFile = path.resolve(process.cwd(), out);
if (!outFile.startsWith(process.cwd() + path.sep)) fail('the output is outside the project');
// The project's egress proxy, when this host has one (else nothing but loopback loads, and each blocked load is noted).
const egress = typeof input.egress === 'string' && existsSync(input.egress) ? input.egress : null;
if (typeof input.egress === 'string' && egress === null) said('warn', 'the project\'s egress proxy is not reachable from here: only loopback loads');
let fileServer = null;
let browser = null;
const cleanup = () => { browser?.close(); stopFileServer(fileServer); };
const timer = setTimeout(() => { cleanup(); fail('timed out after ' + timeoutMs + ' ms'); }, timeoutMs);
try {
  let url = resolved.url;
  if (url === undefined) {
    fileServer = await serveProject(root);
    url = fileUrl(fileServer, root, resolved.file, resolved.suffix);
  }
  browser = await launchBrowser(egress);
  const page = await openPageSession(browser.cdp, { width, height, mobile }, egress);
  await navigate(browser.cdp, page, url, settleMs, timeoutMs);
  const size = await capture(browser.cdp, page, outFile, fullPage, scale ?? 1);
  clearTimeout(timer);
  cleanup();
  process.stdout.write(JSON.stringify({ path: out, width: size.width, height: size.height, problems }) + '\n');
  process.exit(0);
} catch (error) {
  cleanup();
  fail(error instanceof Error ? error.message : String(error));
}
`;

export const HELPER_SOURCE = BROWSER_CORE + SHOT_MAIN;
