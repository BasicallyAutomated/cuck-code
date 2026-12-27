/**
 * The engine calls the egress mode needs (A4b.3), over the same socket as ./../engine.ts but in their own client so
 * the sandbox engine's interface (and the worker's host engine, A3.6) stays as it is.
 *
 * A sandbox in egress mode sits on its OWN network, made by this runner and labelled with it:
 *   `--internal`          no route out (no NAT, no default gateway to the internet);
 *   `gateway_mode_ipv4=isolated`   and no gateway address on the host either (measured on the build host: a plain internal
 *                         network still reaches the host through its gateway; runner/README.md § Networks);
 * holding exactly two containers: the sandbox and its relay (./relay.ts), whose only way on is the proxy's socket.
 */
import { request } from 'node:http';
import { EngineError } from '../engine.ts';

export interface NetworkEngine {
  /** Creates the internal, isolated network (idempotent: an existing one with this runner's label is reused). */
  ensureNetwork(name: string, labels: Readonly<Record<string, string>>): Promise<string>;
  /** Removes it (404 is fine). */
  removeNetwork(name: string): Promise<void>;
  /** The network's labels, or null when there is none. */
  inspectNetwork(name: string): Promise<{ readonly labels: Readonly<Record<string, string>> } | null>;
}

function call(
  socketPath: string,
  method: string,
  path: string,
  body?: unknown,
): Promise<{ status: number; text: string }> {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? undefined : Buffer.from(JSON.stringify(body));
    const req = request(
      {
        socketPath,
        method,
        path,
        headers: payload === undefined ? {} : { 'content-type': 'application/json', 'content-length': payload.length },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => {
          resolve({ status: res.statusCode ?? 0, text: Buffer.concat(chunks).toString('utf8') });
        });
        res.on('error', reject);
      },
    );
    req.on('error', reject);
    req.end(payload);
  });
}

function message(text: string): string {
  try {
    const parsed = JSON.parse(text) as { message?: unknown };
    return typeof parsed.message === 'string' ? parsed.message : text.slice(0, 200);
  } catch {
    return text.slice(0, 200);
  }
}

export function socketNetworks(socketPath: string): NetworkEngine {
  const engine: NetworkEngine = {
    async inspectNetwork(name) {
      const answer = await call(socketPath, 'GET', `/networks/${encodeURIComponent(name)}`);
      if (answer.status === 404) return null;
      if (answer.status >= 400) throw new EngineError(answer.status, message(answer.text));
      const parsed = JSON.parse(answer.text) as { Labels?: Record<string, string> | null };
      return { labels: parsed.Labels ?? {} };
    },
    async ensureNetwork(name, labels) {
      const existing = await engine.inspectNetwork(name);
      if (existing !== null) {
        if (Object.entries(labels).some(([key, value]) => existing.labels[key] !== value)) {
          throw new EngineError(409, `network ${name} exists and is not this runner's`);
        }
        return name;
      }
      const answer = await call(socketPath, 'POST', '/networks/create', {
        Name: name,
        Driver: 'bridge',
        Internal: true,
        Attachable: false,
        EnableIPv6: false,
        Labels: labels,
        Options: { 'com.docker.network.bridge.gateway_mode_ipv4': 'isolated' },
      });
      if (answer.status >= 400) throw new EngineError(answer.status, message(answer.text));
      return name;
    },
    async removeNetwork(name) {
      const answer = await call(socketPath, 'DELETE', `/networks/${encodeURIComponent(name)}`);
      if (answer.status >= 400 && answer.status !== 404) throw new EngineError(answer.status, message(answer.text));
    },
  };
  return engine;
}
