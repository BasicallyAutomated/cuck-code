/**
 * A stand-in for the engine's LAN gateway (server/core/lan/gateway.ts) for the walks: one origin that serves the
 * app's dev server and forwards `/v1/*` and `/blobs/*` (HTTP and WebSocket upgrades) to the walk server with its
 * launch token as the bearer, the way the gateway does for a page it serves. Since L.13 the dev server's page has
 * no other way to the engine's token. The page must carry the gateway's marker (`ENGINE_PAGE_META`, added by
 * `markServedByEngine`), so the app talks to its own origin with the gateway's placeholder token.
 */
import http from 'node:http';
import net from 'node:net';
import type { Page } from '@playwright/test';
import { ENGINE_PAGE_META } from '../../../src/api/worker/local-engine.ts';

export interface WalkGateway {
  readonly url: string;
  close(): Promise<void>;
}

const toEngine = (path: string): boolean => path.startsWith('/v1/') || path.startsWith('/blobs/');

export async function startWalkGateway(options: {
  readonly port: number;
  readonly web: string;
  readonly engine: string;
  readonly token: string;
}): Promise<WalkGateway> {
  const web = new URL(options.web);
  const engine = new URL(options.engine);
  const target = (path: string) => (toEngine(path) ? engine : web);
  const headersFor = (path: string, headers: http.IncomingHttpHeaders): http.OutgoingHttpHeaders => {
    const to = target(path);
    const out: http.OutgoingHttpHeaders = { ...headers, host: to.host };
    if (toEngine(path)) {
      delete out.origin;
      delete out.cookie;
      out.authorization = `Bearer ${options.token}`;
    }
    return out;
  };
  const server = http.createServer((req, res) => {
    const path = req.url ?? '/';
    const to = target(path);
    const upstream = http.request(
      { host: to.hostname, port: to.port, method: req.method, path, headers: headersFor(path, req.headers) },
      (answer) => {
        res.writeHead(answer.statusCode ?? 502, answer.headers);
        answer.pipe(res);
      },
    );
    upstream.on('error', () => {
      res.writeHead(502).end();
    });
    req.pipe(upstream);
  });
  server.on('upgrade', (req, socket, head) => {
    const path = req.url ?? '/';
    const to = target(path);
    const upstream = net.connect(Number(to.port), to.hostname, () => {
      const headers = headersFor(path, req.headers);
      const lines = Object.entries(headers).flatMap(([name, value]) =>
        value === undefined ? [] : (Array.isArray(value) ? value : [String(value)]).map((one) => `${name}: ${one}`),
      );
      upstream.write(`${req.method ?? 'GET'} ${path} HTTP/1.1\r\n${lines.join('\r\n')}\r\n\r\n`);
      if (head.length > 0) upstream.write(head);
      upstream.pipe(socket);
      socket.pipe(upstream);
    });
    upstream.on('error', () => socket.destroy());
    socket.on('error', () => upstream.destroy());
  });
  await new Promise<void>((resolve) => server.listen(options.port, '127.0.0.1', resolve));
  return {
    url: `http://127.0.0.1:${String(options.port)}`,
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections();
        server.close(() => {
          resolve();
        });
      }),
  };
}

/** Marks the page as one the engine's gateway served, before its scripts run. */
export async function markServedByEngine(page: Page): Promise<void> {
  await page.addInitScript((name) => {
    const add = (): boolean => {
      if (document.querySelector(`meta[name="${name}"]`) !== null) return true;
      // Before the parser has made <html>, there is nowhere to put it yet.
      const parent = document.querySelector('head') ?? document.querySelector('html');
      if (parent === null) return false;
      const meta = document.createElement('meta');
      meta.name = name;
      parent.appendChild(meta);
      return true;
    };
    if (!add()) {
      new MutationObserver((_records, observer) => {
        if (add()) observer.disconnect();
      }).observe(document, { childList: true, subtree: true });
    }
  }, ENGINE_PAGE_META);
}
