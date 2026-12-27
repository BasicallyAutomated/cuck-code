/**
 * Content-Security-Policy beyond the document. Tauri sends the configured policy with HTML assets only, and
 * a worker loaded from a URL runs under the policy of its OWN script response (CSP3), not the page's. So
 * src-tauri/src/asset_csp.rs gives every other app response the configured policy, and this spec checks
 * both halves on this OS's webview:
 *  - every script the app serves — api.worker and markdown.worker included — carries exactly the configured
 *    policy (src-tauri/tauri.conf.json `app.security.csp`, generated from config/csp.ts);
 *  - a worker served by the app is held to `connect-src`: asked to fetch a live loopback server outside the
 *    allowlist, the request never reaches it. The probe worker (tests/native/fixtures) exists in the E2E
 *    build only; the app's own workers cannot be told to fetch an arbitrary URL. The server is addressed as
 *    `localhost`, never `127.0.0.1`: a local-mode build allows `http://127.0.0.1:*` (its own engine), and CSP
 *    matches hosts by name, so `localhost` stays outside the allowlist in every build.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { browser, expect } from '@wdio/globals';
import { CSP_PROBE_PATH, type CspProbeOutcome } from '../fixtures/csp-probe.ts';
import { cspViolationCount, waitForBoot } from '../app.ts';

const SRC_TAURI = path.resolve(import.meta.dirname, '../../../src-tauri');
const PROBE_TIMEOUT_MS = 10_000;

type Directives = Readonly<Record<string, readonly string[]>>;

/** `name sources…; …` (or Tauri's object form) as directive → sorted sources. */
function directives(policy: string | Readonly<Record<string, string | readonly string[]>>): Directives {
  const entries =
    typeof policy === 'string'
      ? policy
          .split(';')
          .map((part) => part.trim().split(/\s+/))
          .filter(([name]) => name !== undefined && name !== '')
          .map(([name = '', ...sources]) => [name, sources] as const)
      : Object.entries(policy).map(
          ([name, sources]) => [name, typeof sources === 'string' ? sources.split(/\s+/) : [...sources]] as const,
        );
  return Object.fromEntries(entries.map(([name, sources]) => [name, [...sources].sort()]));
}

function readJson(file: string): unknown {
  return JSON.parse(readFileSync(file, 'utf8'));
}

/** The policy the app is configured with (what Tauri sends with its HTML, before adding hashes). */
function configuredPolicy(): Directives {
  const conf = readJson(path.join(SRC_TAURI, 'tauri.conf.json')) as {
    app: { security: { csp: Record<string, string | readonly string[]> } };
  };
  return directives(conf.app.security.csp);
}

/** Every script in the frontend the E2E binary embeds (its frontendDist), as app paths. */
function servedScripts(): string[] {
  const conf = readJson(path.join(SRC_TAURI, 'tauri.e2e.conf.json')) as { build: { frontendDist: string } };
  const assets = path.join(path.resolve(SRC_TAURI, conf.build.frontendDist), 'assets');
  return readdirSync(assets)
    .filter((file) => file.endsWith('.js'))
    .map((file) => `/assets/${file}`);
}

/** Runs the probe worker in the webview and asks it to fetch `url`. */
async function probeFetch(url: string): Promise<CspProbeOutcome> {
  // The embedded driver awaits a returned promise (W3C Execute Script); `await` unwraps WebdriverIO's typing.
  return await browser.execute(
    (probe: string, target: string, timeoutMs: number) =>
      new Promise<CspProbeOutcome>((resolve) => {
        const worker = new Worker(probe);
        const finish = (result: CspProbeOutcome): void => {
          clearTimeout(timer);
          worker.terminate();
          resolve(result);
        };
        const timer = setTimeout(() => {
          finish('timeout');
        }, timeoutMs);
        worker.addEventListener('message', (event: MessageEvent<CspProbeOutcome>) => {
          finish(event.data);
        });
        worker.addEventListener('error', (event) => {
          finish(`worker error: ${event.message}`);
        });
        worker.postMessage({ url: target });
      }),
    CSP_PROBE_PATH,
    url,
    PROBE_TIMEOUT_MS,
  );
}

describe('native CSP: workers get the policy too', () => {
  /** A live server outside connect-src: every request that reaches it is recorded. */
  let outside: Server;
  let outsideUrl = '';
  const hits: string[] = [];

  before(async () => {
    outside = createServer((request, response) => {
      hits.push(request.url ?? '');
      response.writeHead(200, { 'content-type': 'text/plain', 'access-control-allow-origin': '*' });
      response.end('reached');
    });
    // Every loopback address `localhost` may resolve to (127.0.0.1 or ::1): '::' takes both on a dual-stack host; a
    // host without IPv6 (a container) has only 127.0.0.1.
    await new Promise<void>((resolve) => {
      outside.once('error', () => outside.listen(0, '127.0.0.1', resolve));
      outside.listen(0, '::', resolve);
    });
    outsideUrl = `http://localhost:${String((outside.address() as AddressInfo).port)}`;
    // Control: the server answers (so "no hit" below means the request was never made).
    expect(await (await fetch(`${outsideUrl}/control`)).text()).toBe('reached');
    hits.length = 0;
    await waitForBoot();
  });

  after(async () => {
    await new Promise((resolve) => outside.close(resolve));
  });

  it('serves every script, both app workers included, with exactly the configured policy', async () => {
    const scripts = servedScripts();
    const workers = scripts.filter((script) => /\.worker-[^/]*\.js$/.test(script));
    expect(workers.length).toBeGreaterThanOrEqual(2);
    const served = await browser.execute(
      (paths: string[]) =>
        Promise.all(
          paths.map((script) =>
            fetch(script, { cache: 'no-store' }).then(
              (response) =>
                response.ok ? response.headers.get('content-security-policy') : `HTTP ${String(response.status)}`,
              (error: unknown) => `fetch failed: ${String(error)}`,
            ),
          ),
        ),
      [...scripts, CSP_PROBE_PATH],
    );
    const expected = configuredPolicy();
    const mismatches = [...scripts, CSP_PROBE_PATH].flatMap((script, index) => {
      const header = served[index] ?? null;
      if (header === null) return [`${script}: no Content-Security-Policy header`];
      return isDeepStrictEqual(directives(header), expected) ? [] : [`${script}: ${header}`];
    });
    expect(mismatches).toEqual([]);
  });

  it('lets a worker served by the app fetch its own origin (the probe works)', async () => {
    expect(await probeFetch('/index.html')).toBe('fetched');
  });

  it('holds that worker to connect-src: a server outside the allowlist is never contacted', async () => {
    const outcome = await probeFetch(`${outsideUrl}/from-worker`);
    // A request that left the webview would have arrived by now: an allowed fetch settles only on a response.
    await browser.pause(300);
    expect(hits).toEqual([]);
    expect(outcome).toMatch(/^refused: /);
  });

  it('raised nothing in the document scope', async () => {
    // A worker's refused request is the worker's business: nothing reaches the page's violation log.
    expect(await cspViolationCount()).toBe(0);
  });
});
