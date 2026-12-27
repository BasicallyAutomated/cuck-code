/**
 * The LAN page's anonymous routes for the deploy runner (D.7; self-update PLAN § 3.3): what the runner's health gate,
 * and the watchdog on another machine, can ask of this app without its password. They say nothing but a build id, a
 * readiness bit and the sign-in form; the runner pins the page's certificate (its own TLS pin), so no secret and no
 * person's data is behind them.
 *
 *   GET  /__lan/build            {"build":"cc-<12 hex>"} (null for a hand build): the gate's VERSION check
 *   GET  /__lan/ready            {"ready":true}, else 503 {"ready":false}: the engine's /readyz (the database answers,
 *                                no migration is pending, not shutting down), the gate's READ check
 *   GET  /__lan/login            the sign-in form, 200, whoever asks (gateway.ts): the gate's PAGE check
 *   POST /__lan/deploys/alerts   the runner's and the watchdog's HTTP alert channel, passed to the engine's
 *                                /v1/deploys/incidents/alerts with the CALLER's bearer token (never the launch token),
 *                                which checks it (../../features/incidents/module.ts)
 *
 * An update holds the sessions while its gate runs (../../features/deploys/local-gate.ts), and these answer meanwhile:
 * the gate needs them to.
 */
import { request as httpRequest, type IncomingMessage, type ServerResponse } from 'node:http';
import { pathOf } from './path.ts';

export const BUILD_PATH = '/__lan/build';
export const READY_PATH = '/__lan/ready';
export const ALERTS_PATH = '/__lan/deploys/alerts';
const ENGINE_ALERTS_PATH = '/v1/deploys/incidents/alerts';
const READY_TIMEOUT_MS = 5_000;
const MAX_ALERT_BODY = 64 * 1024;

export interface HealthRouteOptions {
  readonly engine: URL;
  readonly engineToken: string;
  /** This build's id (CUCK_BUILD_ID), or null for a hand build. */
  readonly buildId: string | null;
  readonly headers: Readonly<Record<string, string>>;
}

const json = (res: ServerResponse, status: number, body: unknown, headers: Readonly<Record<string, string>>): void => {
  res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store', ...headers });
  res.end(JSON.stringify(body));
};

/** The engine's readiness, asked on loopback with the launch token: true only for a 200. */
function engineReady(options: HealthRouteOptions): Promise<boolean> {
  return new Promise((resolve) => {
    const asked = httpRequest(
      {
        host: options.engine.hostname,
        port: options.engine.port,
        method: 'GET',
        path: '/readyz',
        headers: { host: options.engine.host, authorization: `Bearer ${options.engineToken}` },
        timeout: READY_TIMEOUT_MS,
      },
      (answer) => {
        answer.resume();
        resolve(answer.statusCode === 200);
      },
    );
    asked.on('timeout', () => asked.destroy());
    asked.on('error', () => {
      resolve(false);
    });
    asked.end();
  });
}

/** The alert, passed on with the caller's own Authorization (the incidents route checks its bearer token). */
function passAlert(req: IncomingMessage, res: ServerResponse, options: HealthRouteOptions): void {
  const length = Number(req.headers['content-length'] ?? '0');
  if (!Number.isFinite(length) || length > MAX_ALERT_BODY) {
    json(res, 413, { error: 'too-large' }, options.headers);
    req.resume();
    return;
  }
  const upstream = httpRequest(
    {
      host: options.engine.hostname,
      port: options.engine.port,
      method: 'POST',
      path: ENGINE_ALERTS_PATH,
      headers: {
        host: options.engine.host,
        'content-type': req.headers['content-type'] ?? 'application/json',
        ...(req.headers.authorization === undefined ? {} : { authorization: req.headers.authorization }),
        ...(req.headers['content-length'] === undefined ? {} : { 'content-length': req.headers['content-length'] }),
      },
    },
    (answer) => {
      res.writeHead(answer.statusCode ?? 502, {
        'content-type': 'application/json',
        'cache-control': 'no-store',
        ...options.headers,
      });
      answer.pipe(res);
    },
  );
  upstream.on('error', () => {
    if (!res.headersSent) json(res, 502, { error: 'engine-unavailable' }, options.headers);
    else res.end();
  });
  let size = 0;
  req.on('data', (chunk: Buffer) => {
    size += chunk.length;
    if (size > MAX_ALERT_BODY) {
      upstream.destroy();
      req.destroy();
    }
  });
  req.pipe(upstream);
}

/** Answers one of the runner's routes; false when the request is not one (the gateway goes on with it). */
export async function answerHealthRoute(
  req: IncomingMessage,
  res: ServerResponse,
  options: HealthRouteOptions,
): Promise<boolean> {
  const path = pathOf(req.url ?? '/');
  if (path === BUILD_PATH && (req.method === 'GET' || req.method === 'HEAD')) {
    json(res, 200, { build: options.buildId }, options.headers);
    return true;
  }
  if (path === READY_PATH && (req.method === 'GET' || req.method === 'HEAD')) {
    const ready = await engineReady(options);
    json(res, ready ? 200 : 503, { ready }, options.headers);
    return true;
  }
  if (path === ALERTS_PATH && req.method === 'POST') {
    passAlert(req, res, options);
    return true;
  }
  return false;
}
