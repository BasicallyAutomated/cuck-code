/**
 * The MCP bridge (server/features/mcp-servers/bridge.ts) run for real with this machine's Node, as the sandbox runs
 * it: one stdio exchange with a real child server, one Streamable HTTP exchange (JSON then an event stream, the
 * session id kept), the same through a plain-HTTP egress proxy (the request goes to the proxy, absolute URI), and an
 * https server whose CONNECT the proxy refuses (the refusal is the answer). The sandbox itself is
 * scripts/verify/mcp-servers.ts's.
 */
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { BRIDGE_JS, readBridgeAnswer, type BridgeJob } from '../../../server/features/mcp-servers/bridge.ts';
import { FAKE_MCP_SERVER_JS } from '../../../server/features/mcp-servers/testing/fake-server.ts';

const dir = mkdtempSync(join(tmpdir(), 'mcp-bridge-'));
const mark = `mcp-bridge-${String(process.pid)}-${String(Date.now())}`;
writeFileSync(join(dir, 'fake.cjs'), FAKE_MCP_SERVER_JS);
const servers: Server[] = [];
afterAll(() => {
  for (const server of servers) server.close();
  rmSync(dir, { recursive: true, force: true });
  for (const suffix of ['started', 'note']) rmSync(`/tmp/${mark}-${suffix}`, { force: true });
});

function bridge(job: BridgeJob, env: Readonly<Record<string, string>> = {}) {
  return new Promise<ReturnType<typeof readBridgeAnswer>>((resolve) => {
    const clean = Object.fromEntries(
      Object.entries(process.env).filter(([key]) => !/^(https?_proxy|HTTPS?_PROXY)$/.test(key)),
    );
    const child = spawn(process.execPath, ['-e', BRIDGE_JS], { cwd: dir, env: { ...clean, ...env } });
    let out = '';
    let err = '';
    child.stdout.on('data', (chunk: Buffer) => (out += chunk.toString()));
    child.stderr.on('data', (chunk: Buffer) => (err += chunk.toString()));
    child.on('close', () => {
      resolve(readBridgeAnswer(out, err));
    });
    child.stdin.end(JSON.stringify(job));
  });
}

const client = { name: 'test', version: '1' };
const stdio = (request: BridgeJob['request']): BridgeJob => ({
  transport: 'stdio',
  command: process.execPath,
  args: ['fake.cjs', mark],
  timeoutMs: 15_000,
  client,
  request,
});

async function listen(handler: Parameters<typeof createServer>[1]): Promise<number> {
  const server = createServer(handler);
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return (server.address() as AddressInfo).port;
}

const bodyOf = (request: IncomingMessage): Promise<string> =>
  new Promise((resolve) => {
    let body = '';
    request.on('data', (chunk: Buffer) => (body += chunk.toString()));
    request.on('end', () => {
      resolve(body);
    });
  });

describe('the bridge over stdio', () => {
  it('lists the tools, then runs one, and starts the server only for the exchange', async () => {
    const listed = await bridge(stdio({ method: 'tools/list' }));
    expect(listed.ok).toBe(true);
    const names = listed.ok ? (listed.result as { tools: { name: string }[] }).tools.map((tool) => tool.name) : [];
    expect(names).toEqual(['echo', 'reach', 'note']);
    expect(existsSync(`/tmp/${mark}-started`)).toBe(true);
    const called = await bridge(stdio({ method: 'tools/call', params: { name: 'echo', arguments: { text: 'hi' } } }));
    expect(called.ok && JSON.stringify(called.result)).toContain('echo hi from');
  });

  it('a server error and a missing program are failures that say so', async () => {
    const wrong = await bridge(stdio({ method: 'tools/call', params: { name: 'nope', arguments: {} } }));
    expect(wrong).toMatchObject({ ok: false, error: expect.stringContaining('no tool nope') as string });
    const missing = await bridge({ ...stdio({ method: 'tools/list' }), command: '/no/such/program' } as BridgeJob);
    expect(missing.ok).toBe(false);
  });
});

/** A Streamable HTTP MCP server: JSON answers, a session id, an event-stream answer for tools/call. */
async function httpServer(seen: { readonly sessions: (string | undefined)[]; readonly urls: string[] }) {
  return listen((request, response) => {
    seen.urls.push(request.url ?? '');
    void bodyOf(request).then((body) => {
      const message = JSON.parse(body) as { id?: number; method: string };
      seen.sessions.push(request.headers['mcp-session-id'] as string | undefined);
      if (message.id === undefined) {
        response.writeHead(202).end();
        return;
      }
      if (message.method === 'initialize') {
        response.writeHead(200, { 'content-type': 'application/json', 'mcp-session-id': 'sess-1' });
        response.end(JSON.stringify({ jsonrpc: '2.0', id: message.id, result: { protocolVersion: '2025-06-18' } }));
        return;
      }
      response.writeHead(200, { 'content-type': 'text/event-stream' });
      response.write(
        `event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/progress' })}\n\n`,
      );
      response.write(
        `data: ${JSON.stringify({ jsonrpc: '2.0', id: message.id, result: { content: [{ type: 'text', text: 'over http' }] } })}\n\n`,
      );
      // The stream stays open: the bridge must finish on the answer, not on the end of the response.
    });
  });
}

describe('the bridge over Streamable HTTP', () => {
  it('keeps the session id and reads an answer from an event stream that stays open', async () => {
    const seen = { sessions: [] as (string | undefined)[], urls: [] as string[] };
    const port = await httpServer(seen);
    const answer = await bridge({
      transport: 'http',
      url: `http://127.0.0.1:${String(port)}/mcp`,
      timeoutMs: 10_000,
      client,
      request: { method: 'tools/call', params: { name: 'x', arguments: {} } },
    });
    expect(answer.ok && JSON.stringify(answer.result)).toContain('over http');
    expect(seen.sessions).toEqual([undefined, 'sess-1', 'sess-1']);
  });

  it('goes through the egress proxy when the sandbox has one', async () => {
    const seen = { sessions: [] as (string | undefined)[], urls: [] as string[] };
    const port = await httpServer(seen);
    const proxied: string[] = [];
    const proxy = await listen((request, response) => {
      proxied.push(request.url ?? '');
      void bodyOf(request).then(async (body) => {
        const target = new URL(request.url ?? '');
        const upstream = await fetch(target, {
          method: 'POST',
          headers: Object.fromEntries(
            Object.entries(request.headers).filter(
              (entry): entry is [string, string] => typeof entry[1] === 'string' && entry[0] !== 'host',
            ),
          ),
          body,
        });
        response.writeHead(upstream.status, Object.fromEntries(upstream.headers.entries()));
        const reader = upstream.body?.getReader();
        for (;;) {
          const chunk = await reader?.read();
          if (chunk === undefined || chunk.done) break;
          response.write(chunk.value);
        }
        response.end();
      });
    });
    const answer = await bridge(
      {
        transport: 'http',
        url: `http://127.0.0.1:${String(port)}/mcp`,
        timeoutMs: 10_000,
        client,
        request: { method: 'tools/list' },
      },
      { HTTP_PROXY: `http://127.0.0.1:${String(proxy)}` },
    );
    expect(answer.ok).toBe(true);
    expect(proxied.length).toBeGreaterThanOrEqual(3);
    expect(proxied.every((url) => url.startsWith(`http://127.0.0.1:${String(port)}/mcp`))).toBe(true);
  });

  it('an https server whose CONNECT the proxy refuses fails with the proxy’s refusal', async () => {
    const proxy = createServer();
    servers.push(proxy);
    proxy.on('connect', (_request, socket) => {
      socket.end('HTTP/1.1 403 Forbidden\r\n\r\n');
    });
    await new Promise<void>((resolve) => proxy.listen(0, '127.0.0.1', resolve));
    const port = (proxy.address() as AddressInfo).port;
    const answer = await bridge(
      {
        transport: 'http',
        url: 'https://mcp.undeclared.example/mcp',
        timeoutMs: 10_000,
        client,
        request: { method: 'tools/list' },
      },
      { HTTPS_PROXY: `http://127.0.0.1:${String(port)}` },
    );
    expect(answer).toMatchObject({
      ok: false,
      error: expect.stringContaining('the egress proxy refused mcp.undeclared.example (403)') as string,
    });
  });
});
