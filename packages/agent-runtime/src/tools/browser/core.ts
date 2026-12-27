/**
 * The browser core both helper scripts are made of (`screenshot_page.mjs` and `browser.mjs`, 2026-11-29): plain
 * JavaScript run by Node in the session's own sandbox, with no npm package. It finds a Chromium (the image's
 * Playwright one, or any Chromium, Chrome or Edge installed there), starts it headless, and drives it over the
 * DevTools protocol with Node's built-in WebSocket.
 *
 * Network (the page under test):
 *  - A loopback URL (the agent's own dev server, or the project-file server below) is loaded directly.
 *  - Every other http(s) request the page makes is PAUSED (`Fetch.requestPaused`) and sent by this script to the
 *    project's egress proxy over its Unix socket (`egress`), as an absolute-form request (`GET https://… HTTP/1.1`):
 *    the proxy opens the TLS itself, so it sees the METHOD, and the page-asset hosts get GET and HEAD only
 *    (runner/src/egress/decide.ts). The answer is handed back to the page (`Fetch.fulfillRequest`); a refusal reaches
 *    the page as the proxy's 403 and is noted with its reason.
 *  - Chromium itself is launched with the proxy too (`--proxy-server`, a relay on this namespace's 127.0.0.1 to the
 *    same socket: never an environment variable, which Chromium does not read), so anything the pause does not see
 *    (a WebSocket) also goes only through the proxy, and the resolver maps every other name to NOTFOUND: nothing
 *    reaches the network around it.
 *  - With no egress socket (a worker's lease, a host without the proxy), nothing but loopback loads, and each blocked
 *    request is noted.
 *
 * A project FILE is served from a private loopback server of its own (the project folder only, read-only), not opened
 * as file://: a page that loads modules, fetches its data or a 3D model works the way it will once hosted.
 *
 * What the page says (console messages, uncaught exceptions, failed loads, network refusals, dialogs) is kept: as
 * `problems` (the errors, for screenshot_page) and as `events` (every line, drained by each browser call).
 */
export const BROWSER_CORE = String.raw`import { spawn } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, writeFileSync, mkdirSync, existsSync, rmSync, realpathSync, statSync, createReadStream } from 'node:fs';
import { createServer, request as httpRequest } from 'node:http';
import { pipeline } from 'node:stream';
import { connect as netConnect, createServer as createNetServer } from 'node:net';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';

const LOOPBACK = /^(localhost|\[::1\]|127(\.\d{1,3}){3})$/;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// What went wrong on the page (console errors, uncaught exceptions, files that did not load), and every line it said.
const problems = [];
const events = [];
// (A missing favicon is the browser asking on its own, not the page: left out.)
const note = (text) => {
  const line = String(text);
  if (line.includes('/favicon.ico')) return;
  if (problems.length < 20) problems.push(line.slice(0, 400));
  said('error', line);
};
function said(level, text) {
  events.push({ level, text: String(text).slice(0, 600) });
  if (events.length > 300) events.splice(0, events.length - 300);
}
const drainEvents = () => events.splice(0, events.length);

/** The page to open: a loopback URL as it is, or a project file (inside the project, by real path). */
function resolveTarget(target, root) {
  if (target.kind === 'url') {
    let url;
    try { url = new URL(target.value); } catch { throw new Error('not a URL: ' + target.value); }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('only http(s) loopback URLs and project files');
    if (url.username !== '' || url.password !== '') throw new Error('a URL with credentials is refused');
    if (!LOOPBACK.test(url.hostname)) throw new Error('only this sandbox\'s own loopback is reachable, not ' + url.hostname);
    return { url: url.href };
  }
  // A #fragment or ?query is part of the page's address, not of the file's name: the file lookup leaves it off.
  const cut = target.value.search(/[?#]/);
  const name = cut < 0 ? target.value : target.value.slice(0, cut);
  const suffix = cut < 0 ? '' : target.value.slice(cut);
  const file = path.resolve(root, name);
  if (!existsSync(file)) throw new Error('no such file: ' + name);
  const real = realpathSync(file);
  if (real !== root && !real.startsWith(root + path.sep)) throw new Error('the file is outside the project');
  return { file: real, suffix };
}

// The project's own files over a private loopback server (read-only, nothing outside the project folder).
const TYPES = { '.html': 'text/html', '.htm': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript',
  '.cjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.map': 'application/json',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
  '.webp': 'image/webp', '.avif': 'image/avif', '.ico': 'image/x-icon', '.wasm': 'application/wasm',
  '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.otf': 'font/otf', '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json', '.bin': 'application/octet-stream', '.txt': 'text/plain', '.xml': 'application/xml',
  '.mp4': 'video/mp4', '.webm': 'video/webm', '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.ogg': 'audio/ogg' };
function serveProject(root) {
  const server = createServer((req, res) => {
    let rel;
    try { rel = decodeURIComponent(new URL(req.url ?? '/', 'http://x').pathname); } catch { res.writeHead(400).end(); return; }
    let file = path.resolve(root, '.' + rel);
    try {
      if (existsSync(file) && statSync(file).isDirectory()) file = path.join(file, 'index.html');
      const real = realpathSync(file);
      if (real !== root && !real.startsWith(root + path.sep)) { note('refused (outside the project): ' + rel); res.writeHead(403).end(); return; }
      res.writeHead(200, { 'content-type': TYPES[path.extname(real).toLowerCase()] ?? 'application/octet-stream', 'cache-control': 'no-store' });
      // pipeline, not pipe: a client that goes away mid-transfer destroys the read stream, so no descriptor stays on the file.
      pipeline(createReadStream(real), res, () => {});
    } catch { note('not found: ' + rel); res.writeHead(404).end(); }
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
}
/** Stops the file server and drops every open connection (and so every stream still reading a project file). */
const stopFileServer = (server) => { try { server?.close(); server?.closeAllConnections?.(); } catch {} };
/** The URL that opens a project file (relative to the root) on its file server. */
const fileUrl = (server, root, file, suffix = '') =>
  'http://127.0.0.1:' + server.address().port + '/' + path.relative(root, file).split(path.sep).map(encodeURIComponent).join('/') + suffix;

function findBrowser() {
  const named = process.env.SCREENSHOT_BROWSER;
  if (named && existsSync(named)) return named;
  const bases = [process.env.PLAYWRIGHT_BROWSERS_PATH, '/ms-playwright', path.join(homedir(), '.cache', 'ms-playwright')];
  for (const base of bases) {
    if (!base || !existsSync(base)) continue;
    const entries = readdirSync(base).sort().reverse();
    for (const prefix of ['chromium_headless_shell-', 'chromium-']) {
      for (const entry of entries) {
        if (!entry.startsWith(prefix)) continue;
        for (const rel of ['chrome-linux/headless_shell', 'chrome-linux/chrome', 'chrome-headless-shell-linux64/chrome-headless-shell', 'chrome-linux64/chrome']) {
          const candidate = path.join(base, entry, rel);
          if (existsSync(candidate)) return candidate;
        }
      }
    }
  }
  // An installed browser: Chromium, Chrome or Edge, where each installs itself.
  const programs = [process.env.PROGRAMFILES, process.env['PROGRAMFILES(X86)'], process.env.LOCALAPPDATA].filter(Boolean);
  const installed = [
    '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome-stable', '/usr/bin/google-chrome',
    '/opt/google/chrome/chrome', '/usr/bin/microsoft-edge', '/usr/bin/brave-browser',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    ...programs.flatMap((dir) => [path.join(dir, 'Google', 'Chrome', 'Application', 'chrome.exe'), path.join(dir, 'Microsoft', 'Edge', 'Application', 'msedge.exe')]),
    '/snap/bin/chromium',
  ];
  for (const candidate of installed) if (existsSync(candidate)) return candidate;
  return null;
}

/** A listener on this namespace's 127.0.0.1 whose every connection is spliced onto the proxy's Unix socket. */
function relayToSocket(socketPath) {
  return new Promise((resolve, reject) => {
    const server = createNetServer((inside) => {
      const out = netConnect(socketPath);
      inside.pipe(out);
      out.pipe(inside);
      const close = () => { inside.destroy(); out.destroy(); };
      for (const side of [inside, out]) { side.on('error', close); side.on('close', close); }
    });
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
}

/** Starts the browser (with the proxy when there is one) and connects to it over the DevTools protocol. */
async function launchBrowser(egress) {
  const binary = findBrowser();
  if (binary === null) throw new Error('no browser found on this machine: install Chromium or Chrome here (or set SCREENSHOT_BROWSER to one)');
  // A SHORT temp folder for the browser: Chromium keeps its single-instance socket in TMPDIR, and a socket path past
  // 108 characters aborts it ("Socket path too long"); a session's TMPDIR sits deep in the project folder (measured on
  // apphost, 2026-11-26). /tmp (the sandbox's own, private one) where there is one.
  const shortTmp = existsSync('/tmp') ? '/tmp' : tmpdir();
  const profile = mkdtempSync(path.join(shortTmp, 'shot-'));
  const relay = egress ? await relayToSocket(egress) : null;
  const chrome = spawn(binary, [
    // WebGL on the CPU (SwiftShader) where there is no GPU: a 3D page renders. (--use-angle=swiftshader breaks
    // Playwright's headless shell's capture: measured 2026-11-26.)
    '--headless', '--no-sandbox', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage', '--hide-scrollbars',
    '--no-first-run', '--remote-debugging-port=0', '--user-data-dir=' + profile, '--autoplay-policy=no-user-gesture-required',
    ...(relay ? ['--proxy-server=http://127.0.0.1:' + relay.address().port] : []),
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1, EXCLUDE [::1]', 'about:blank',
  ], {
    // Its error output is kept (the tail): a browser that does not start says why, instead of a bare "did not start".
    stdio: ['ignore', 'ignore', 'pipe'],
    // Its own home, config and cache in the throwaway profile: a user with no writable home (a container's app user,
    // a sandbox) otherwise crashes Debian's Chromium in its crash reporter before it starts (measured on apphost).
    env: { ...process.env, TMPDIR: shortTmp, HOME: profile, XDG_CONFIG_HOME: path.join(profile, 'config'), XDG_CACHE_HOME: path.join(profile, 'cache') },
  });
  let chromeErr = '';
  chrome.stderr.on('data', (chunk) => { chromeErr = (chromeErr + chunk.toString()).slice(-3000); });
  let chromeExit = null;
  chrome.on('exit', (code, signal) => { chromeExit = signal ? 'signal ' + signal : 'exit ' + code; });
  chrome.on('error', (error) => { chromeExit = 'could not run ' + binary + ': ' + error.message; });
  const why = () => {
    const lines = chromeErr.split('\n').filter((line) => line.trim() !== '' && !/dbus|Fontconfig|bluez|GetVSync/i.test(line));
    return lines.slice(-6).join(' | ').slice(-1200);
  };
  const close = () => { chrome.kill('SIGKILL'); relay?.close(); try { rmSync(profile, { recursive: true, force: true }); } catch {} };
  try {
    const file = path.join(profile, 'DevToolsActivePort');
    let wsUrl = null;
    for (let i = 0; i < 200 && wsUrl === null; i += 1) {
      if (existsSync(file)) {
        const [port, wsPath] = readFileSync(file, 'utf8').split('\n');
        if (port && wsPath) { wsUrl = 'ws://127.0.0.1:' + port + wsPath; break; }
      }
      if (chromeExit !== null) throw new Error('the browser (' + binary + ') ended before it started (' + chromeExit + '): ' + (why() || 'no error output'));
      await sleep(50);
    }
    if (wsUrl === null) throw new Error('the browser (' + binary + ') did not start within 10 s: ' + (why() || 'no error output'));
    const cdp = await connectCdp(wsUrl);
    return { cdp, close, binary, exited: () => chromeExit };
  } catch (error) {
    close();
    throw error;
  }
}

/** One DevTools connection: send(method, params, sessionId), and listeners for events by method. */
async function connectCdp(wsUrl) {
  const ws = new WebSocket(wsUrl);
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = () => reject(new Error('DevTools connection failed')); });
  let nextId = 1;
  const pending = new Map();
  const waiting = [];
  const handlers = [];
  ws.onmessage = (message) => {
    const data = JSON.parse(String(message.data));
    if (data.id !== undefined) {
      const p = pending.get(data.id);
      pending.delete(data.id);
      if (p) data.error ? p.reject(new Error(data.error.message)) : p.resolve(data.result);
      return;
    }
    for (const w of [...waiting]) if (w.method === data.method && w.sessionId === data.sessionId) { waiting.splice(waiting.indexOf(w), 1); w.resolve(data.params); }
    for (const handler of handlers) handler(data.method, data.params ?? {}, data.sessionId);
  };
  ws.onclose = () => { for (const p of pending.values()) p.reject(new Error('the browser closed its DevTools connection')); pending.clear(); };
  return {
    send: (method, params = {}, sessionId) => new Promise((resolve, reject) => {
      const id = nextId++;
      pending.set(id, { resolve, reject });
      ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    }),
    /** The next event method of sessionId, or null after timeoutMs. */
    event: (method, sessionId, timeoutMs) => new Promise((resolve) => {
      const entry = { method, sessionId, resolve };
      waiting.push(entry);
      setTimeout(() => { const at = waiting.indexOf(entry); if (at !== -1) { waiting.splice(at, 1); resolve(null); } }, timeoutMs);
    }),
    on: (handler) => handlers.push(handler),
    close: () => ws.close(),
  };
}

// ── The page's network: loopback directly, everything else through the egress proxy (see the header) ──────────
const NOT_FORWARDED = new Set(['connection', 'keep-alive', 'proxy-connection', 'proxy-authorization', 'transfer-encoding', 'te', 'trailer', 'upgrade', 'content-length', 'content-encoding', 'host']);
const MAX_BODY = 64 * 1024 * 1024;

/** One request through the proxy's socket, absolute-form, its answer read whole (identity encoding). */
function viaProxy(socketPath, request, url) {
  return new Promise((resolve, reject) => {
    const headers = {};
    for (const [name, value] of Object.entries(request.headers ?? {})) {
      if (!name.startsWith(':') && !NOT_FORWARDED.has(name.toLowerCase())) headers[name] = value;
    }
    headers['accept-encoding'] = 'identity';
    headers.host = url.host;
    const body = typeof request.postData === 'string' ? Buffer.from(request.postData) : null;
    if (body !== null) headers['content-length'] = String(body.length);
    const req = httpRequest({ socketPath, method: request.method, path: url.href, headers, timeout: 30000 });
    req.on('response', (res) => {
      const chunks = [];
      let size = 0;
      res.on('data', (chunk) => {
        size += chunk.length;
        if (size > MAX_BODY) { req.destroy(new Error('the answer is larger than 64 MB')); return; }
        chunks.push(chunk);
      });
      res.on('end', () => {
        const out = [];
        for (let i = 0; i < res.rawHeaders.length; i += 2) {
          const name = res.rawHeaders[i];
          if (!NOT_FORWARDED.has(name.toLowerCase())) out.push({ name, value: res.rawHeaders[i + 1] });
        }
        const refused = res.headers['x-egress-refused'];
        resolve({ status: res.statusCode ?? 502, headers: out, body: Buffer.concat(chunks), refused: typeof refused === 'string' ? refused : null });
      });
      res.on('error', reject);
    });
    req.on('timeout', () => req.destroy(new Error('no answer within 30 s')));
    req.on('error', reject);
    req.end(body ?? undefined);
  });
}

/** Decides one paused request: loopback goes on, the rest through the proxy (or nowhere, with no proxy). */
async function routeRequest(cdp, sessionId, params, egress) {
  const { requestId, request } = params;
  const goOn = () => cdp.send('Fetch.continueRequest', { requestId }, sessionId).catch(() => undefined);
  let url;
  try { url = new URL(request.url); } catch { return goOn(); }
  if ((url.protocol !== 'http:' && url.protocol !== 'https:') || LOOPBACK.test(url.hostname)) return goOn();
  if (!egress) {
    note('blocked (this browser reaches only this machine\'s loopback here): ' + request.method + ' ' + url.host);
    return cdp.send('Fetch.failRequest', { requestId, errorReason: 'NameNotResolved' }, sessionId).catch(() => undefined);
  }
  try {
    const answer = await viaProxy(egress, request, url);
    if (answer.refused !== null) note('refused by the project\'s egress proxy (' + answer.refused + '): ' + request.method + ' ' + url.host);
    else if (answer.status >= 400) note(String(answer.status) + ' from ' + url.host + url.pathname);
    await cdp.send('Fetch.fulfillRequest', { requestId, responseCode: answer.status, responseHeaders: answer.headers, body: answer.body.toString('base64') }, sessionId);
  } catch (error) {
    note('could not load ' + url.host + ' through the egress proxy: ' + (error instanceof Error ? error.message : String(error)));
    await cdp.send('Fetch.failRequest', { requestId, errorReason: 'Failed' }, sessionId).catch(() => undefined);
  }
}

/** A page of its own on the browser, its console and network watched, sized to the viewport. */
async function openPageSession(cdp, viewport, egress) {
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  cdp.on((method, p, from) => {
    if (from !== sessionId) return;
    if (method === 'Fetch.requestPaused') void routeRequest(cdp, sessionId, p, egress);
    else if (method === 'Runtime.exceptionThrown') note('uncaught: ' + (p.exceptionDetails?.exception?.description ?? p.exceptionDetails?.text ?? 'an exception'));
    else if (method === 'Runtime.consoleAPICalled') {
      const text = (p.args ?? []).map((a) => a.value ?? a.unserializableValue ?? a.description ?? '').join(' ');
      if (p.type === 'error' || p.type === 'assert') note('console.error: ' + text);
      else said(p.type === 'warning' ? 'warn' : p.type, text);
    } else if (method === 'Log.entryAdded') {
      const text = p.entry.text + (p.entry.url ? ' (' + p.entry.url + ')' : '');
      if (p.entry.level === 'error') note(text);
      else said(p.entry.level, text);
    } else if (method === 'Page.javascriptDialogOpening') {
      said('dialog', p.type + ': ' + p.message);
      void cdp.send('Page.handleJavaScriptDialog', { accept: true }, sessionId).catch(() => undefined);
    } else if (method === 'Inspector.targetCrashed') note('the page crashed');
  });
  await cdp.send('Page.enable', {}, sessionId);
  await cdp.send('Runtime.enable', {}, sessionId);
  await cdp.send('Log.enable', {}, sessionId);
  await cdp.send('Fetch.enable', { patterns: [{ urlPattern: '*', requestStage: 'Request' }] }, sessionId);
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: viewport.width, height: viewport.height, deviceScaleFactor: 1, mobile: viewport.mobile }, sessionId);
  return { targetId, sessionId, viewport };
}

/** Loads url and waits for its load event (or says it did not come), its fonts, then settleMs. */
async function navigate(cdp, page, url, settleMs, loadTimeoutMs) {
  const loaded = cdp.event('Page.loadEventFired', page.sessionId, loadTimeoutMs);
  const nav = await cdp.send('Page.navigate', { url }, page.sessionId);
  if (nav.errorText) throw new Error('could not load ' + url + ': ' + nav.errorText);
  if ((await loaded) === null) said('warn', 'the page did not finish loading within ' + String(Math.round(loadTimeoutMs / 1000)) + ' s');
  await settle(cdp, page, settleMs);
}

/** Lets fonts and late scripts arrive. */
async function settle(cdp, page, settleMs) {
  await cdp.send('Runtime.evaluate', { expression: 'document.fonts ? document.fonts.ready.then(() => true) : true', awaitPromise: true, timeout: 5000 }, page.sessionId).catch(() => undefined);
  if (settleMs > 0) await sleep(settleMs);
}

/** A PNG of the page (the whole scroll height with fullPage, at most 16000 px), written to outFile. */
async function capture(cdp, page, outFile, fullPage, scale = 1) {
  const { width, height, mobile } = page.viewport;
  const params = { format: 'png' };
  if (fullPage) {
    const metrics = await cdp.send('Page.getLayoutMetrics', {}, page.sessionId);
    const size = metrics.cssContentSize ?? metrics.contentSize;
    const fullHeight = Math.min(Math.max(Math.ceil(size.height), height), 16000);
    await cdp.send('Emulation.setDeviceMetricsOverride', { width, height: fullHeight, deviceScaleFactor: 1, mobile }, page.sessionId);
    params.clip = { x: 0, y: 0, width, height: fullHeight, scale };
    params.captureBeyondViewport = true;
  } else if (scale < 1) params.clip = { x: 0, y: 0, width, height, scale };
  const shot = await cdp.send('Page.captureScreenshot', params, page.sessionId);
  if (fullPage) await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile }, page.sessionId);
  const png = Buffer.from(shot.data, 'base64');
  mkdirSync(path.dirname(outFile), { recursive: true });
  writeFileSync(outFile, png);
  return { width: png.readUInt32BE(16), height: png.readUInt32BE(20) };
}
`;
