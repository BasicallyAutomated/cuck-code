/**
 * WebdriverIO config for native E2E against the real Tauri app, through the EMBEDDED provider: the app
 * itself runs a W3C WebDriver server (tauri-plugin-wdio-webdriver, loopback only), so the same suite runs
 * on Linux/WebKitGTK, Windows/WebView2 and macOS/WKWebView without tauri-driver, WebKitWebDriver or
 * msedgedriver (the latter breaks on elevated Windows hosts with WebView2 ≥ 150).
 *
 * The app under test is the PORTABLE E2E build — cargo feature `e2e`, src-tauri/tauri.e2e.conf.json and
 * the identity overlay from ./e2e-identity.ts — run from the build directory, never installed:
 *
 *   E2E_APP=<built binary>  pnpm exec wdio run tests/native/wdio.conf.ts      (Linux: under xvfb-run)
 *
 * docker/run.sh e2e-linux and the CI e2e jobs build it and set E2E_APP. Every run picks a free loopback
 * port for the WebDriver server (passed to the app as TAURI_WEBDRIVER_PORT), so concurrent runs and a stale
 * app from a crashed run never collide and nothing listens on a predictable port.
 */
import { createServer } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import type { TauriServiceOptions } from '@wdio/tauri-service';

/** Asks the OS for a free port on 127.0.0.1 (the app binds it a moment later; the window is tiny). */
function freeLoopbackPort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.unref();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = typeof address === 'object' && address !== null ? address.port : 0;
      server.close(() => {
        if (port > 0) resolve(port);
        else reject(new Error('could not reserve a loopback port'));
      });
    });
  });
}

const app = process.env['E2E_APP'];
if (app === undefined || app === '') {
  throw new Error('E2E_APP must point at the E2E build of the app (see docker/run.sh e2e-linux)');
}

// Chosen ONCE, in the launcher, and exported: worker processes inherit the environment and re-evaluate
// this file, and @wdio/tauri-service's direct-eval client (1.4.0 and 1.5.0) (`browser.tauri.execute`) reads the port
// only from TAURI_WEBDRIVER_PORT, ignoring `embeddedPort`.
const reused = Number(process.env['TAURI_WEBDRIVER_PORT']);
const webdriverPort = Number.isInteger(reused) && reused > 0 ? reused : await freeLoopbackPort();
process.env['TAURI_WEBDRIVER_PORT'] = String(webdriverPort);

// Local mode's spec (specs/local-mode.e2e.ts): the folder the E2E build's folder picker answers with
// (APP_E2E_LOCAL_FOLDER, read by src-tauri/src/local_mode.rs in E2E builds only, instead of the native dialog). Chosen
// once in the launcher, like the port, so the app and every worker agree; the spec writes the project into it.
process.env['APP_E2E_LOCAL_FOLDER'] ??= path.join(os.tmpdir(), `app-e2e-local-${String(process.pid)}`, 'tiny-math');

// The local-mode engine (src-tauri/src/engine.rs; E2E builds honour these two): this run's Node and the repo's server.
process.env['CUCK_NODE'] ??= process.execPath;
process.env['CUCK_ENGINE_ENTRY'] ??= path.resolve(import.meta.dirname, '../../server/main.ts');

const service: TauriServiceOptions = {
  appBinaryPath: path.resolve(app),
  driverProvider: 'embedded',
  embeddedPort: webdriverPort,
  // Cold WebKitGTK start under Xvfb with software rendering is slow on CI runners.
  startTimeout: 90_000,
  captureBackendLogs: true,
  captureFrontendLogs: true,
  backendLogLevel: 'info',
  frontendLogLevel: 'warn',
};

export const config: WebdriverIO.Config = {
  runner: 'local',
  specs: ['./specs/**/*.e2e.ts'],
  // One app at a time. The embedded provider starts ONE app process for the run (onPrepare) and gives every spec
  // file its own WebDriver session on it: a spec that needs a fresh document loads a route first (openRoute).
  maxInstances: 1,
  capabilities: [{ browserName: 'tauri' }],
  services: [['@wdio/tauri-service', service]],
  framework: 'mocha',
  reporters: ['spec'],
  mochaOpts: { ui: 'bdd', timeout: 120_000 },
  logLevel: 'warn',
  outputDir: path.resolve(import.meta.dirname, '../../test-results/native'),
  waitforTimeout: 15_000,
  connectionRetryCount: 1,
};
