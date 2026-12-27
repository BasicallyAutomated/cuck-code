/**
 * The tunnel door's timeouts (./tunnel-door.ts): a TLSSocket built by hand and a server that never listens get none
 * of a listener's, so the door keeps its own. A tunnel's bytes are untrusted (they come from any paired agent): a
 * silent one ends at the handshake deadline, a handshaken one that never asks for anything at the dispatch deadline,
 * and one that asked and then goes quiet at the idle time. The end-to-end proof is verify-worker-tunnel.
 */
import { duplexPair, type Duplex } from 'node:stream';
import { connect as tlsConnect } from 'node:tls';
import { describe, expect, it } from 'vitest';
import { makeGatewayCertificate } from './certificate.ts';
import { createTunnelDoor } from './tunnel-door.ts';

const certificate = makeGatewayCertificate('tunnel-door-test', new Date());
const TAG = { tunnelId: `wt_${'A'.repeat(22)}`, agentId: 'agent-1', kind: 'socket' as const };
const closed = (stream: Duplex) =>
  new Promise<number>((resolve) => {
    const started = Date.now();
    if (stream.destroyed) resolve(0);
    stream.once('close', () => {
      resolve(Date.now() - started);
    });
  });

function door() {
  return createTunnelDoor({
    handlers: {
      // `/slow` answers once its whole body arrived; anything else at once.
      request: (req, res) => {
        if (req.url !== '/slow') {
          res.end('ok');
          return;
        }
        req.resume();
        req.on('end', () => res.end('ok'));
      },
      upgrade: (_req, socket) => {
        socket.destroy();
      },
    },
    certificate: () => certificate,
    timeouts: { handshakeMs: 150, dispatchMs: 400, idleMs: 900 },
  });
}

/** A TLS client over the agent's end of a fresh tunnel (the app's end handed to the door). */
function tunnel(served = door()) {
  const [app, agent] = duplexPair();
  served.accept(app, TAG);
  return { app, agent, served };
}

describe('the tunnel door', () => {
  it('ends a tunnel that never completes its TLS handshake', async () => {
    const { app } = tunnel();
    const ms = await closed(app);
    expect(ms).toBeLessThan(400);
  });

  it('ends a handshaken tunnel that never sends a request', async () => {
    const { app, agent } = tunnel();
    const client = tlsConnect({ socket: agent, rejectUnauthorized: false });
    await new Promise<void>((resolve) =>
      client.once('secureConnect', () => {
        resolve();
      }),
    );
    const started = Date.now();
    await closed(app);
    expect(Date.now() - started).toBeLessThan(800);
  });

  it('serves a request sent after the handshake deadline, then wants the next one within the dispatch deadline', async () => {
    const { app, agent } = tunnel();
    const client = tlsConnect({ socket: agent, rejectUnauthorized: false });
    await new Promise<void>((resolve) =>
      client.once('secureConnect', () => {
        resolve();
      }),
    );
    await new Promise((resolve) => setTimeout(resolve, 250));
    const answer = new Promise<string>((resolve) => {
      let text = '';
      client.on('data', (chunk: Buffer) => {
        text += chunk.toString('latin1');
        if (text.endsWith('ok')) resolve(text);
      });
    });
    client.write('GET /v1/x HTTP/1.1\r\nHost: x\r\n\r\n');
    expect(await answer).toContain('200 OK');
    const started = Date.now();
    await closed(app);
    expect(Date.now() - started).toBeLessThan(800);
  });

  it('ends a tunnel whose request body stops arriving, at the idle time', async () => {
    const { app, agent } = tunnel();
    const client = tlsConnect({ socket: agent, rejectUnauthorized: false });
    await new Promise<void>((resolve) =>
      client.once('secureConnect', () => {
        resolve();
      }),
    );
    client.write('POST /slow HTTP/1.1\r\nHost: x\r\nContent-Length: 10\r\n\r\nx');
    const started = Date.now();
    await closed(app);
    // Past the dispatch deadline (the request lifted it), ended by the idle time.
    expect(Date.now() - started).toBeGreaterThan(700);
    expect(Date.now() - started).toBeLessThan(2_000);
  });
});
