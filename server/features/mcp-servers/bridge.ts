/**
 * The MCP bridge (A5.3): a small Node program that runs INSIDE the project's sandbox, never in this process, and does
 * one MCP exchange: `initialize`, `notifications/initialized`, then one request (`tools/list` or `tools/call`).
 *
 *  - stdio: it starts the server's program (no shell) in the project's root and speaks newline-delimited JSON-RPC
 *    on its stdin and stdout, answering any request the server makes of the client with "method not found", then
 *    ends it once the answer is in;
 *  - http (Streamable HTTP): it POSTs each message to the server's URL THROUGH the sandbox's egress proxy (the
 *    HTTPS_PROXY the runner gives an egress sandbox: a CONNECT tunnel for https, an absolute-URI request for http),
 *    keeping the `Mcp-Session-Id` the server hands out, reading a JSON or an event-stream answer.
 *
 * Credentials (D9, D10) travel IN THE JOB, on stdin: a stdio server's environment values are given to its process
 * only (never the bridge's command line), an HTTP server's filled-in headers and bearer token go on its requests. A
 * 401 is answered with `status: 401`, so the engine can refresh the sign-in once and retry (./oauth.ts).
 *
 * Its input is one JSON job on stdin, its output one JSON line on stdout: `{ ok: true, result }` or
 * `{ ok: false, error, stderr? }`. It needs only Node (the coding image's), no packages. Plain JavaScript in a string
 * because it is sent to the sandbox as `node -e <script>`.
 */

/** The job the bridge reads on stdin. */
export type BridgeJob =
  | {
      readonly transport: 'stdio';
      readonly command: string;
      readonly args: readonly string[];
      /** The entry's environment mappings with their secrets' values (given to the server's process only). */
      readonly env?: Readonly<Record<string, string>>;
      readonly timeoutMs: number;
      readonly client: { readonly name: string; readonly version: string };
      readonly request: { readonly method: string; readonly params?: Readonly<Record<string, unknown>> };
    }
  | {
      readonly transport: 'http';
      readonly url: string;
      /** The entry's header templates filled in, and the OAuth bearer token (sent on every request). */
      readonly headers?: Readonly<Record<string, string>>;
      readonly timeoutMs: number;
      readonly client: { readonly name: string; readonly version: string };
      readonly request: { readonly method: string; readonly params?: Readonly<Record<string, unknown>> };
    };

export type BridgeAnswer =
  | { readonly ok: true; readonly result: unknown }
  | {
      readonly ok: false;
      readonly error: string;
      readonly stderr?: string;
      /** An HTTP server's status when that is why it failed (401: the sign-in is missing or refused). */
      readonly status?: number;
    };

export const BRIDGE_JS = String.raw`'use strict';
const { spawn } = require('node:child_process');
const http = require('node:http');
const https = require('node:https');
const tls = require('node:tls');
const VERSION = '2025-06-18';
const CAP = 4 * 1024 * 1024;
let done = false;
function out(value) {
  if (done) return;
  done = true;
  process.stdout.write(JSON.stringify(value) + '\n', () => process.exit(0));
}
function fail(error, stderr) {
  out({ ok: false, error: String((error && error.message) || error).slice(0, 2000), ...(stderr ? { stderr: stderr.slice(-2000) } : {}), ...(error && typeof error.status === 'number' ? { status: error.status } : {}) });
}
const init = (client) => ({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: VERSION, capabilities: {}, clientInfo: client } });
const initialized = { jsonrpc: '2.0', method: 'notifications/initialized' };
const second = (job) => ({ jsonrpc: '2.0', id: 2, method: job.request.method, ...(job.request.params ? { params: job.request.params } : {}) });
const answer = (response, stderr) => response.error
  ? fail(new Error('the server answered an error: ' + String(response.error.message || 'error') + (response.error.code !== undefined ? ' (' + response.error.code + ')' : '')), stderr)
  : out({ ok: true, result: response.result });

function stdio(job) {
  let child;
  try {
    child = spawn(job.command, job.args, { stdio: ['pipe', 'pipe', 'pipe'], cwd: process.cwd(), env: { ...process.env, ...(job.env || {}) } });
  } catch (error) { fail(error); return; }
  let buffer = '';
  let stderr = '';
  let total = 0;
  const waiting = new Map();
  const send = (message) => { try { child.stdin.write(JSON.stringify(message) + '\n'); } catch (error) { fail(error, stderr); } };
  const ask = (message) => new Promise((resolve) => { waiting.set(message.id, resolve); send(message); });
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (chunk) => {
    total += chunk.length;
    if (total > CAP) { child.kill('SIGKILL'); fail(new Error('the server wrote more than 4 MB'), stderr); return; }
    buffer += chunk;
    let at;
    while ((at = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, at).trim();
      buffer = buffer.slice(at + 1);
      if (line === '') continue;
      let message;
      try { message = JSON.parse(line); } catch { continue; }
      if (message === null || typeof message !== 'object') continue;
      if (typeof message.method === 'string' && message.id !== undefined) {
        send({ jsonrpc: '2.0', id: message.id, error: { code: -32601, message: 'this client offers no ' + message.method } });
        continue;
      }
      const resolve = message.id !== undefined ? waiting.get(message.id) : undefined;
      if (resolve) { waiting.delete(message.id); resolve(message); }
    }
  });
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (chunk) => { stderr = (stderr + chunk).slice(-8000); });
  child.on('error', (error) => fail(error, stderr));
  child.on('exit', (code, signal) => {
    for (const resolve of waiting.values()) resolve({ error: { message: 'the server exited (' + (code === null ? signal : code) + ') before it answered' } });
    waiting.clear();
  });
  (async () => {
    const first = await ask(init(job.client));
    if (first.error) { fail(new Error('initialize failed: ' + String(first.error.message || 'error')), stderr); return; }
    send(initialized);
    const response = await ask(second(job));
    try { child.stdin.end(); } catch {}
    child.kill('SIGTERM');
    setTimeout(() => child.kill('SIGKILL'), 1000).unref();
    answer(response, stderr);
  })().catch((error) => { child.kill('SIGKILL'); fail(error, stderr); });
}

function proxyFor(url) {
  const value = url.protocol === 'https:' ? (process.env.HTTPS_PROXY || process.env.https_proxy) : (process.env.HTTP_PROXY || process.env.http_proxy);
  return value ? new URL(value) : null;
}
function tunnel(proxy, url) {
  const agent = new https.Agent({ keepAlive: false });
  const port = url.port || '443';
  agent.createConnection = (options, callback) => {
    const connect = http.request({ host: proxy.hostname, port: proxy.port || 80, method: 'CONNECT', path: url.hostname + ':' + port, headers: { host: url.hostname + ':' + port } });
    connect.on('connect', (response, socket) => {
      if (response.statusCode !== 200) { socket.destroy(); callback(new Error('the egress proxy refused ' + url.hostname + ' (' + response.statusCode + ')')); return; }
      callback(null, tls.connect({ socket, servername: url.hostname }));
    });
    connect.on('error', (error) => callback(error));
    connect.end();
  };
  return agent;
}
function post(url, headers, body, id) {
  const proxy = proxyFor(url);
  const secure = url.protocol === 'https:';
  const options = { method: 'POST', host: url.hostname, port: url.port || (secure ? 443 : 80), path: url.pathname + url.search, headers: { ...headers, 'content-length': Buffer.byteLength(body) } };
  if (proxy !== null) {
    if (secure) options.agent = tunnel(proxy, url);
    else { options.host = proxy.hostname; options.port = proxy.port || 80; options.path = url.href; options.headers.host = url.host; }
  }
  return new Promise((resolve, reject) => {
    const request = (secure ? https : http).request(options, (response) => {
      const type = String(response.headers['content-type'] || '');
      const session = response.headers['mcp-session-id'];
      let text = '';
      response.setEncoding('utf8');
      const finish = (message) => { resolve({ status: response.statusCode, session, message }); response.destroy(); };
      response.on('data', (chunk) => {
        text += chunk;
        if (text.length > CAP) { request.destroy(new Error('the answer is larger than 4 MB')); return; }
        if (!type.includes('text/event-stream') || id === null) return;
        let at;
        while ((at = text.search(/\r?\n\r?\n/)) >= 0) {
          const block = text.slice(0, at);
          text = text.slice(at).replace(/^\r?\n\r?\n/, '');
          const data = block.split(/\r?\n/).filter((line) => line.startsWith('data:')).map((line) => line.slice(5).trimStart()).join('\n');
          if (data === '') continue;
          try { const message = JSON.parse(data); if (message && message.id === id) { finish(message); return; } } catch {}
        }
      });
      response.on('end', () => {
        if (type.includes('application/json') && text.trim() !== '') {
          try { resolve({ status: response.statusCode, session, message: JSON.parse(text) }); } catch (error) { reject(error); }
        } else resolve({ status: response.statusCode, session, message: null, text });
      });
      response.on('error', reject);
    });
    request.on('error', reject);
    request.end(body);
  });
}
async function httpJob(job) {
  const url = new URL(job.url);
  let session = null;
  const headers = () => ({ ...(job.headers || {}), 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': VERSION, ...(session ? { 'mcp-session-id': session } : {}) });
  const exchange = async (message) => {
    const id = message.id === undefined ? null : message.id;
    const reply = await post(url, headers(), JSON.stringify(message), id);
    if (typeof reply.session === 'string' && reply.session !== '') session = reply.session;
    if (reply.status === 401) { const error = new Error('HTTP 401: the server asks for a sign-in'); error.status = 401; throw error; }
    if (reply.status >= 400) throw new Error('HTTP ' + reply.status + (reply.text ? ': ' + String(reply.text).slice(0, 300) : ''));
    if (id !== null && reply.message === null) throw new Error('the server sent no answer (HTTP ' + reply.status + ')');
    return reply.message;
  };
  const first = await exchange(init(job.client));
  if (first.error) throw new Error('initialize failed: ' + String(first.error.message || 'error'));
  await exchange(initialized);
  answer(await exchange(second(job)));
}

let input = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => { input += chunk; });
process.stdin.on('end', () => {
  let job;
  try { job = JSON.parse(input); } catch (error) { fail(error); return; }
  setTimeout(() => fail(new Error('the MCP server did not answer within ' + job.timeoutMs + ' ms')), job.timeoutMs).unref();
  if (job.transport === 'stdio') stdio(job);
  else httpJob(job).catch((error) => fail(error));
});
`;

/** The bridge's answer from its stdout (its last JSON line), or a failure naming what came back. */
export function readBridgeAnswer(stdout: string, stderr: string): BridgeAnswer {
  const lines = stdout.trim().split('\n');
  const last = lines[lines.length - 1] ?? '';
  try {
    const parsed = JSON.parse(last) as unknown;
    if (typeof parsed === 'object' && parsed !== null && 'ok' in parsed) {
      const record = parsed as Record<string, unknown>;
      if (record['ok'] === true) return { ok: true, result: record['result'] };
      return {
        ok: false,
        error: typeof record['error'] === 'string' ? record['error'] : 'the bridge failed',
        ...(typeof record['stderr'] === 'string' ? { stderr: record['stderr'] } : {}),
        ...(typeof record['status'] === 'number' ? { status: record['status'] } : {}),
      };
    }
  } catch {
    // Not the bridge's answer: report what the sandbox said instead.
  }
  return { ok: false, error: 'the MCP bridge gave no answer', stderr: (stderr || stdout).slice(-2000) };
}
