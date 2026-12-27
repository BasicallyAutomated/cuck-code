/**
 * `cuck open` on a real engine: the page answers this computer's browser and nothing else. The refusals are what stands
 * between any web site the person visits and an engine that runs commands, so each is tried as a browser sends it.
 */
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { until } from '../../../server/features/machines/fixture.ts';
import { envName } from '../src/brand.ts';
import { browserCommand, openMain } from '../src/commands/open/index.ts';
import type { MainIo } from '../src/main.ts';

type Headers = Record<string, string>;
const stop = new AbortController();
let home = '';
let out = '';
let shown = '';
let port = 0;
let opening: Promise<number> | undefined;

const ioOf = (signal: AbortSignal, write: (text: string) => void): MainIo => ({
  env: {
    PATH: process.env['PATH'],
    HOME: home,
    [envName('APP_DIR')]: path.join(home, 'app'),
    [envName('CONFIG_DIR')]: path.join(home, 'config'),
    [envName('STATE_DIR')]: path.join(home, 'state'),
    LOCAL_VAULT_STORE: 'file',
    WORKER_GATEWAY_PORT: '0',
    NO_COLOR: '1',
  },
  cwd: home,
  stdin: Readable.from([]),
  stdout: { write: (text: string) => (write(text), true) },
  stderr: { write: () => true },
  signal,
});

/** One request with exactly these headers (`fetch` would not let a test set Host or Sec-Fetch-*). */
const ask = (route: string, headers: Headers = {}, method = 'GET') =>
  new Promise<{ status: number; body: string }>((resolve, reject) => {
    const request = http.request({ host: '127.0.0.1', port, path: route, method, headers }, (response) => {
      let body = '';
      response.setEncoding('utf8');
      response.on('data', (chunk: string) => (body += chunk));
      response.on('end', () => {
        resolve({ status: response.statusCode ?? 0, body });
      });
    });
    request.on('error', reject);
    request.end();
  });

const socket = (headers: Headers) =>
  new Promise<string>((resolve) => {
    const ws = new WebSocket(`ws://127.0.0.1:${String(port)}/v1/realtime`, { headers });
    ws.on('open', () => {
      resolve('open');
      ws.terminate();
    });
    ws.on('unexpected-response', (_, response) => {
      resolve(String(response.statusCode));
    });
    ws.on('error', () => undefined);
  });

beforeAll(async () => {
  home = await mkdtemp(path.join(os.tmpdir(), 'open-'));
  await mkdir(path.join(home, 'web'));
  await writeFile(
    path.join(home, 'web', 'index.html'),
    '<!doctype html><html><head></head><body>the app</body></html>',
  );
  const io = ioOf(stop.signal, (text) => (out += text));
  opening = openMain(['--web-root', path.join(home, 'web')], io, { ports: [0, 0], show: (url) => (shown = url) });
  await until(() => shown !== '', 'the page to open', 60_000);
  port = Number(new URL(shown).port);
}, 90_000);

afterAll(async () => {
  stop.abort();
  await opening?.catch(() => undefined);
  await rm(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

describe('cuck open', () => {
  it('shows the app on this computer, with no password, and leaves the network page alone', async () => {
    expect(new URL(shown).hostname).toBe('127.0.0.1');
    expect(out).toContain(shown);
    const page = await ask('/');
    expect(page.status).toBe(200);
    expect(page.body).toContain('cuck-served-by-engine');
    expect((await ask('/v1/machines')).status).toBe(200);
    expect(await readdir(path.join(home, 'app'))).not.toContain('lan.json');
  });

  it('answers its own page and its own socket', async () => {
    const host = `127.0.0.1:${String(port)}`;
    const own = { host, origin: `http://${host}`, 'sec-fetch-site': 'same-origin' };
    expect((await ask('/v1/machines', own)).status).toBe(200);
    expect(await socket({ origin: `http://${host}` })).toBe('open');
  });

  it.each<[string, Headers]>([
    [
      'a site whose name was pointed at this computer',
      { host: 'evil.example:47810', origin: 'http://evil.example:47810' },
    ],
    ['another site', { origin: 'https://evil.example', 'sec-fetch-site': 'cross-site' }],
    ['another site that sends no origin', { 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'no-cors' }],
    ['a sandboxed preview', { origin: 'null', 'sec-fetch-site': 'cross-site' }],
    ['another port of this computer', { origin: 'http://127.0.0.1:47811', 'sec-fetch-site': 'same-site' }],
    [
      'another site framing it',
      { 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'iframe' },
    ],
  ])('refuses %s', async (_, headers) => {
    for (const route of ['/', '/v1/machines', '/__lan/login']) expect((await ask(route, headers)).status).toBe(403);
    expect((await ask('/v1/machines', headers, 'POST')).status).toBe(403);
    expect(await socket(headers)).toBe('403');
  });

  it('opens from a link on another site, for reading the page only', async () => {
    const link = { 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' };
    expect((await ask('/', link)).status).toBe(200);
    expect((await ask('/v1/machines', link, 'POST')).status).toBe(403);
  });

  it('opens beside an engine that already runs, and closing it leaves that engine running', async () => {
    const second = new AbortController();
    let address = '';
    let text = '';
    const io = ioOf(second.signal, (part) => (text += part));
    const done = openMain(['--web-root', path.join(home, 'web')], io, {
      ports: [port, 0],
      show: (url) => (address = url),
    });
    await until(() => address !== '', 'the second page', 30_000);
    expect(text).toContain('already running');
    // The first page has the port: the second took a free one.
    expect(new URL(address).port).not.toBe(String(port));
    second.abort();
    expect(await done).toBe(0);
    expect((await ask('/v1/machines')).status).toBe(200);
  });

  it('knows each system’s way to open an address', () => {
    expect(browserCommand('u', 'darwin')[0]).toBe('open');
    expect(browserCommand('u', 'win32')).toEqual(['rundll32', ['url.dll,FileProtocolHandler', 'u']]);
    expect(browserCommand('u', 'linux')[0]).toBe('xdg-open');
  });
});
