/**
 * Who takes a matrix cell's screenshot (A4.5). A SHOOTER lives on one machine and knows its browsers; the matrix
 * places each cell on a machine that fits (./plan.ts) and asks that machine's shooter.
 *
 * `LocalShooter` is the server host's: the project's folder is served on a loopback port of its own with the
 * shipped header set of a published build (CSP `sandbox` without `allow-same-origin`: the page runs at an opaque
 * origin, ../previews/headers.ts), and each shot is a fresh browser (Playwright: Chromium, Firefox or WebKit,
 * whichever are installed), the viewport's size, animations off, the caret hidden. Playwright is loaded when the first
 * shot is asked for, so a server without it answers "no browser" instead of failing to start.
 */
import { createReadStream } from 'node:fs';
import { realpath, stat } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import type { MatrixBrowser, MatrixViewport } from '../../../src/api/contract/runs.ts';
import { safetyHeaders } from '../previews/headers.ts';

export interface ShotRequest {
  /** The project's folder on the server host. */
  readonly root: string;
  /** The page, relative to it. */
  readonly page: string;
  readonly browser: MatrixBrowser;
  readonly viewport: MatrixViewport;
  readonly settleMs: number;
  readonly signal: AbortSignal;
}

export type ShotResult =
  | {
      readonly ok: true;
      readonly png: Buffer;
      /** Where and how it was taken, for the attempt's note (default: its size). */
      readonly note?: string;
    }
  | { readonly ok: false; readonly reason: string };

export interface Shooter {
  readonly machineId: string;
  readonly machineName: string;
  /** The browsers it can shoot with. */
  browsers(): Promise<readonly MatrixBrowser[]>;
  shoot(request: ShotRequest): Promise<ShotResult>;
  close(): Promise<void>;
}

const TYPES: Readonly<Record<string, string>> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.wasm': 'application/wasm',
  '.woff2': 'font/woff2',
};

/** The project's files on loopback, never outside its folder (a symlink out is refused like a `..`). */
async function serveFolder(root: string): Promise<{ readonly server: Server; readonly base: string }> {
  const realRoot = await realpath(root);
  const server = createServer((request, response) => {
    void (async () => {
      const wanted = decodeURIComponent((request.url ?? '/').split('?')[0] ?? '/');
      const file = path.join(realRoot, wanted.endsWith('/') ? `${wanted}index.html` : wanted);
      const real = await realpath(file).catch(() => null);
      const info = real === null ? null : await stat(real).catch(() => null);
      if (real === null || !real.startsWith(`${realRoot}${path.sep}`) || info?.isFile() !== true) {
        response.writeHead(404, safetyHeaders()).end();
        return;
      }
      response.writeHead(200, {
        ...safetyHeaders(),
        'content-type': TYPES[path.extname(real).toLowerCase()] ?? 'application/octet-stream',
        'content-length': String(info.size),
      });
      createReadStream(real).pipe(response);
    })();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { server, base: `http://127.0.0.1:${String((server.address() as AddressInfo).port)}/` };
}

type Playwright = typeof import('playwright');

export class LocalShooter implements Shooter {
  readonly machineId: string;
  readonly machineName: string;
  #playwright: Promise<Playwright | null> | null = null;
  #browsers: Promise<readonly MatrixBrowser[]> | null = null;
  readonly #only: readonly MatrixBrowser[] | null;

  constructor(options: {
    readonly machineId: string;
    readonly machineName: string;
    /** Limit it to these browsers (a test, a server that should not run one). */
    readonly only?: readonly MatrixBrowser[];
  }) {
    this.machineId = options.machineId;
    this.machineName = options.machineName;
    this.#only = options.only ?? null;
  }

  #load(): Promise<Playwright | null> {
    this.#playwright ??= import('playwright').then(
      (module) => module,
      () => null,
    );
    return this.#playwright;
  }

  browsers(): Promise<readonly MatrixBrowser[]> {
    this.#browsers ??= (async () => {
      const playwright = await this.#load();
      if (playwright === null) return [];
      const found: MatrixBrowser[] = [];
      for (const name of ['chromium', 'firefox', 'webkit'] as const) {
        if (this.#only !== null && !this.#only.includes(name)) continue;
        const executable = playwright[name].executablePath();
        if (
          await stat(executable).then(
            () => true,
            () => false,
          )
        )
          found.push(name);
      }
      return found;
    })();
    return this.#browsers;
  }

  async shoot(request: ShotRequest): Promise<ShotResult> {
    const playwright = await this.#load();
    if (playwright === null) return { ok: false, reason: 'No browser automation on the server host.' };
    if (!(await this.browsers()).includes(request.browser))
      return { ok: false, reason: `No ${request.browser} on ${this.machineName}.` };
    let browser: Awaited<ReturnType<Playwright['chromium']['launch']>>;
    try {
      browser = await playwright[request.browser].launch({ headless: true, timeout: 60_000 });
    } catch (error) {
      return { ok: false, reason: `${request.browser} did not start: ${firstLine(error)}` };
    }
    const { server, base } = await serveFolder(request.root);
    try {
      const context = await browser.newContext({
        viewport: { width: request.viewport.width, height: request.viewport.height },
        deviceScaleFactor: 1,
        reducedMotion: 'reduce',
      });
      const page = await context.newPage();
      const response = await page.goto(new URL(request.page, base).href, { waitUntil: 'load', timeout: 30_000 });
      if (response?.ok() !== true)
        return { ok: false, reason: `The page answered ${String(response?.status() ?? 'nothing')}.` };
      await page.waitForTimeout(request.settleMs);
      if (request.signal.aborted) return { ok: false, reason: 'Stopped.' };
      const png = await page.screenshot({ type: 'png', animations: 'disabled', caret: 'hide' });
      return { ok: true, png };
    } catch (error) {
      return { ok: false, reason: firstLine(error) };
    } finally {
      await browser.close().catch(() => undefined);
      server.closeAllConnections();
      server.close();
    }
  }

  close(): Promise<void> {
    return Promise.resolve();
  }
}

function firstLine(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error);
  return (text.split('\n')[0] ?? text).slice(0, 300);
}
