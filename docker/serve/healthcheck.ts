/**
 * The container's HEALTHCHECK. The engine's `/healthz` is on its loopback port (random, written to the attach file in
 * the data folder), not on the page; the page's own port is checked as well, so a dead page is unhealthy too. The page
 * is probed on SERVE_BIND when that is one address (host networking bound to the LAN address listens there only),
 * else on loopback. Exit 0 healthy, 1 not.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';

const dir = process.env['SERVE_DATA_DIR'] ?? '/data';
const pagePort = process.env['LAN_PORT'] ?? '47800';
const bind = process.env['SERVE_BIND'] ?? '';
const pageHost =
  bind === '' || bind === '0.0.0.0' || bind === '::' ? '127.0.0.1' : bind.includes(':') ? `[${bind}]` : bind;
const within = (url: string): Promise<Response> =>
  fetch(url, { signal: AbortSignal.timeout(4000), redirect: 'manual' });

try {
  const attach = JSON.parse(readFileSync(path.join(dir, 'engine.attach.json'), 'utf8')) as { port: number };
  const health = await within(`http://127.0.0.1:${String(attach.port)}/healthz`);
  if (!health.ok) throw new Error(`/healthz answered ${String(health.status)}`);
  // The page answers (200, or its sign-in); only a refused connection is a failure.
  await within(`http://${pageHost}:${pagePort}/`);
} catch (error) {
  process.stderr.write(`unhealthy: ${error instanceof Error ? error.message : String(error)}\n`);
  process.exit(1);
}
