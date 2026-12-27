/**
 * The helper script the browser tools ship (`browser.mjs`, 2026-11-29): the browser core (./core.ts) plus two mains.
 *
 *   node browser.mjs daemon <config.json>   the agent session's browser: ONE page, kept open across calls, behind a
 *                                           Unix socket (config `socket`); it ends after `idleMs` with no call, on
 *                                           `close`, or with its process (a background process of the tool host,
 *                                           which a turn's end stops). It may start the agent's dev server beside
 *                                           itself (`server`): that server shares its loopback, which a separately
 *                                           started command in a sandbox without the internet does not.
 *   node browser.mjs call                   one request on stdin ({ socket, request, waitMs }), its answer printed as
 *                                           one JSON line; `waitMs` waits for a daemon that is still starting.
 *
 * A request is { op, … }: `ping`, `open` (a loopback URL or a project file), `act` (one action: click, type, press,
 * key_down, key_up, hold, move, scroll, wait, wait_for, viewport, evaluate, screenshot, frames, reload, back,
 * console) and `close`. Every answer carries the page's URL and title and what the page said since the last call
 * (`events`), and a screenshot path when one was taken. It checks every target again (loopback or a project file),
 * because it is the last thing between the browser and the page.
 */
import { BROWSER_CORE } from './core.ts';

/** Where the helper is written in the project: the host app's own folder (`appFolderOf` of its brand). */
export const browserHelperPath = (appFolder: string): string => `${appFolder}/tools/browser.mjs`;

const MAINS = String.raw`
// ── Keys: a name ("Enter", "ArrowLeft", "a", "Space", "KeyW", "Control+a") as the DevTools key event it is ─────
const NAMED = {
  enter: ['Enter', 'Enter', 13, '\r'], tab: ['Tab', 'Tab', 9, ''], escape: ['Escape', 'Escape', 27, ''], esc: ['Escape', 'Escape', 27, ''],
  backspace: ['Backspace', 'Backspace', 8, ''], delete: ['Delete', 'Delete', 46, ''], space: [' ', 'Space', 32, ' '], ' ': [' ', 'Space', 32, ' '],
  arrowup: ['ArrowUp', 'ArrowUp', 38, ''], arrowdown: ['ArrowDown', 'ArrowDown', 40, ''], arrowleft: ['ArrowLeft', 'ArrowLeft', 37, ''], arrowright: ['ArrowRight', 'ArrowRight', 39, ''],
  up: ['ArrowUp', 'ArrowUp', 38, ''], down: ['ArrowDown', 'ArrowDown', 40, ''], left: ['ArrowLeft', 'ArrowLeft', 37, ''], right: ['ArrowRight', 'ArrowRight', 39, ''],
  home: ['Home', 'Home', 36, ''], end: ['End', 'End', 35, ''], pageup: ['PageUp', 'PageUp', 33, ''], pagedown: ['PageDown', 'PageDown', 34, ''],
  shift: ['Shift', 'ShiftLeft', 16, ''], control: ['Control', 'ControlLeft', 17, ''], ctrl: ['Control', 'ControlLeft', 17, ''],
  alt: ['Alt', 'AltLeft', 18, ''], meta: ['Meta', 'MetaLeft', 91, ''], cmd: ['Meta', 'MetaLeft', 91, ''],
};
for (let n = 1; n <= 12; n += 1) NAMED['f' + n] = ['F' + n, 'F' + n, 111 + n, ''];
const MODIFIER_BITS = { Alt: 1, Control: 2, Meta: 4, Shift: 8 };

/** The key event fields of one key name (no modifiers), or throws. */
function keyOf(name) {
  const lower = name.toLowerCase();
  if (NAMED[lower]) { const [key, code, vk, text] = NAMED[lower]; return { key, code, vk, text }; }
  const codeLetter = /^key([a-z])$/i.exec(name);
  const digit = /^digit([0-9])$/i.exec(name);
  const ch = codeLetter ? codeLetter[1].toLowerCase() : digit ? digit[1] : name;
  if ([...ch].length !== 1) throw new Error('unknown key: ' + name + ' (use a character or a name such as Enter, Space, ArrowLeft, Escape, Tab, F5)');
  if (/[a-z]/i.test(ch)) return { key: ch, code: 'Key' + ch.toUpperCase(), vk: ch.toUpperCase().charCodeAt(0), text: ch };
  if (/[0-9]/.test(ch)) return { key: ch, code: 'Digit' + ch, vk: ch.charCodeAt(0), text: ch };
  return { key: ch, code: '', vk: 0, text: ch };
}
/** "Control+Shift+a" → the key and the modifiers held with it. */
function chordOf(name) {
  const parts = name.length > 1 && name.includes('+') ? name.split('+').filter((part) => part !== '') : [name];
  const main = keyOf(parts.at(-1) ?? name);
  let modifiers = 0;
  for (const part of parts.slice(0, -1)) {
    const mod = keyOf(part).key;
    if (MODIFIER_BITS[mod] === undefined) throw new Error('not a modifier: ' + part + ' (Control, Shift, Alt or Meta)');
    modifiers |= MODIFIER_BITS[mod];
  }
  if (main.key.length === 1 && (modifiers & 8) !== 0) main.key = main.key.toUpperCase();
  if ((modifiers & (1 | 2 | 4)) !== 0) main.text = '';
  return { ...main, modifiers };
}
const keyEvent = (type, k) => ({
  type: type === 'keyDown' && k.text === '' ? 'rawKeyDown' : type,
  key: k.key, code: k.code, windowsVirtualKeyCode: k.vk, nativeVirtualKeyCode: k.vk, modifiers: k.modifiers ?? 0,
  ...(type === 'keyDown' && k.text !== '' ? { text: k.text, unmodifiedText: k.text } : {}),
});

// ── The session ──────────────────────────────────────────────────────────────────────────────────────────────
const VIEWPORTS = { desktop: [1280, 800, false], laptop: [1440, 900, false], tablet: [768, 1024, true], phone: [390, 844, true], 'phone-landscape': [844, 390, true] };
const viewportOf = (request, fallback) => {
  if (request.width !== undefined && request.height !== undefined) return { width: request.width, height: request.height, mobile: request.mobile === true };
  const named = VIEWPORTS[request.viewport ?? ''];
  return named ? { width: named[0], height: named[1], mobile: named[2] } : fallback;
};

async function daemon(configFile) {
  const config = JSON.parse(readFileSync(configFile, 'utf8'));
  const root = realpathSync(process.cwd());
  const egress = typeof config.egress === 'string' && existsSync(config.egress) ? config.egress : null;
  if (typeof config.egress === 'string' && egress === null) said('warn', 'the project\'s egress proxy is not reachable from here: only loopback loads');
  const idleMs = config.idleMs ?? 600000;
  let browser = null;
  let page = null;
  let fileServer = null;
  let devServer = null;
  let idle = null;
  let shots = 0;
  const shutdown = (code) => {
    try { browser?.close(); } catch {}
    stopFileServer(fileServer);
    try { if (devServer && devServer.child.exitCode === null) process.kill(-devServer.child.pid, 'SIGTERM'); } catch {}
    try { rmSync(config.socket, { force: true }); } catch {}
    process.exit(code);
  };
  const touch = () => { clearTimeout(idle); idle = setTimeout(() => shutdown(0), idleMs); };
  for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.on(signal, () => shutdown(0));

  const state = async () => {
    if (page === null) return { url: null, title: null };
    const answer = await browser.cdp.send('Runtime.evaluate', { expression: 'JSON.stringify([location.href, document.title])', returnByValue: true }, page.sessionId).catch(() => null);
    const [url, title] = answer?.result?.value ? JSON.parse(answer.result.value) : [null, null];
    return { url, title };
  };
  const serverState = () => devServer === null ? undefined : {
    command: devServer.command,
    running: devServer.child.exitCode === null && devServer.child.signalCode === null,
    exitCode: devServer.child.exitCode,
    output: devServer.output.slice(-2000),
  };
  const shotPath = () => { shots += 1; return config.shotPrefix + '-' + String(shots) + '.png'; };
  const screenshot = async (fullPage) => {
    const out = shotPath();
    const outFile = path.resolve(root, out);
    if (!outFile.startsWith(root + path.sep)) throw new Error('the output is outside the project');
    const size = await capture(browser.cdp, page, outFile, fullPage === true);
    return { path: out, ...size };
  };
  const evaluate = async (expression, timeoutMs = 10000) => {
    const answer = await browser.cdp.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true, timeout: timeoutMs, userGesture: true }, page.sessionId);
    if (answer.exceptionDetails) throw new Error('the expression threw: ' + (answer.exceptionDetails.exception?.description ?? answer.exceptionDetails.text ?? 'an exception').slice(0, 1500));
    return answer.result.value;
  };

  /** Where to click: a CSS selector's element, the element showing a text, or x,y; scrolled into view. */
  const pointOf = async (request) => {
    if (typeof request.x === 'number' && typeof request.y === 'number' && request.selector === undefined && request.text === undefined) return { x: request.x, y: request.y, what: 'x ' + request.x + ', y ' + request.y };
    const found = await evaluate('(' + FIND_ELEMENT + ')(' + JSON.stringify(request.selector ?? null) + ', ' + JSON.stringify(request.text ?? null) + ')');
    if (!found || !found.found) throw new Error(found?.why ?? 'the element was not found');
    return { x: found.x, y: found.y, what: found.what };
  };
  const mouse = (type, x, y, extra = {}) => browser.cdp.send('Input.dispatchMouseEvent', { type, x, y, ...extra }, page.sessionId);
  const click = async (point, count) => {
    await mouse('mouseMoved', point.x, point.y);
    for (let n = 1; n <= count; n += 1) {
      await mouse('mousePressed', point.x, point.y, { button: 'left', buttons: 1, clickCount: n });
      await mouse('mouseReleased', point.x, point.y, { button: 'left', buttons: 0, clickCount: n });
    }
  };
  const key = (type, k) => browser.cdp.send('Input.dispatchKeyEvent', keyEvent(type, k), page.sessionId);

  async function act(request) {
    const done = {};
    switch (request.action) {
      case 'click':
      case 'double_click': {
        const point = await pointOf(request);
        await click(point, request.action === 'double_click' ? 2 : 1);
        done.clicked = point.what;
        break;
      }
      case 'move': {
        const point = await pointOf(request);
        await mouse('mouseMoved', point.x, point.y);
        done.moved = point.what;
        break;
      }
      case 'type': {
        if (request.selector !== undefined || request.x !== undefined) await click(await pointOf(request), 1);
        await browser.cdp.send('Input.insertText', { text: request.text ?? '' }, page.sessionId);
        done.typed = (request.text ?? '').length;
        break;
      }
      case 'press': {
        const names = request.keys ?? (request.key === undefined ? [] : [request.key]);
        if (names.length === 0) throw new Error('press needs key or keys');
        for (const name of names) {
          const k = chordOf(name);
          await key('keyDown', k);
          await key('keyUp', k);
          if ((request.ms ?? 0) > 0) await sleep(request.ms);
        }
        done.pressed = names;
        break;
      }
      case 'key_down':
      case 'key_up': {
        if (request.key === undefined) throw new Error(request.action + ' needs key');
        await key(request.action === 'key_down' ? 'keyDown' : 'keyUp', chordOf(request.key));
        done[request.action === 'key_down' ? 'down' : 'up'] = request.key;
        break;
      }
      case 'hold': {
        const names = request.keys ?? (request.key === undefined ? [] : [request.key]);
        if (names.length === 0) throw new Error('hold needs key or keys');
        const held = names.map(chordOf);
        for (const k of held) await key('keyDown', k);
        await sleep(request.ms ?? 500);
        for (const k of held.reverse()) await key('keyUp', k);
        done.held = names;
        done.ms = request.ms ?? 500;
        break;
      }
      case 'scroll': {
        if (request.selector !== undefined && request.dy === undefined && request.dx === undefined) {
          await evaluate('(() => { const el = document.querySelector(' + JSON.stringify(request.selector) + '); if (!el) throw new Error("no element matches the selector"); el.scrollIntoView({ block: "center" }); return true; })()');
          done.scrolledTo = request.selector;
          break;
        }
        const point = request.selector !== undefined || request.x !== undefined ? await pointOf(request) : { x: page.viewport.width / 2, y: page.viewport.height / 2 };
        await mouse('mouseWheel', point.x, point.y, { deltaX: request.dx ?? 0, deltaY: request.dy ?? 400 });
        await sleep(200);
        done.scrolled = { dx: request.dx ?? 0, dy: request.dy ?? 400 };
        break;
      }
      case 'wait':
        await sleep(request.ms ?? 500);
        done.waited = request.ms ?? 500;
        break;
      case 'wait_for': {
        const timeout = request.ms ?? 10000;
        const check = '(' + FIND_ELEMENT + ')(' + JSON.stringify(request.selector ?? null) + ', ' + JSON.stringify(request.text ?? null) + ', true)';
        const until = Date.now() + timeout;
        let found = null;
        while (Date.now() < until) {
          found = await evaluate(check).catch(() => null);
          if (found?.found) break;
          await sleep(100);
        }
        if (!found?.found) throw new Error('not there after ' + timeout + ' ms: ' + (found?.why ?? 'the element was not found'));
        done.found = found.what;
        break;
      }
      case 'viewport': {
        const next = viewportOf(request, null);
        if (next === null) throw new Error('viewport needs a name (desktop, laptop, tablet, phone, phone-landscape) or width and height');
        page.viewport = next;
        await browser.cdp.send('Emulation.setDeviceMetricsOverride', { width: next.width, height: next.height, deviceScaleFactor: 1, mobile: next.mobile }, page.sessionId);
        done.viewport = next;
        break;
      }
      case 'evaluate': {
        if (typeof request.expression !== 'string') throw new Error('evaluate needs expression');
        const value = await evaluate(request.expression, request.ms ?? 10000);
        const text = JSON.stringify(value === undefined ? null : value);
        done.value = text.length > 8000 ? { truncated: true, json: text.slice(0, 8000) } : value === undefined ? null : value;
        break;
      }
      case 'reload':
        await navigate(browser.cdp, page, (await state()).url ?? 'about:blank', request.ms ?? 300, 30000);
        break;
      case 'back':
        await evaluate('history.back()');
        await sleep(request.ms ?? 500);
        break;
      case 'screenshot':
      case 'console':
        break;
      case 'frames': {
        const count = Math.min(Math.max(request.count ?? 4, 2), 9);
        const interval = Math.min(Math.max(request.ms ?? 250, 30), 5000);
        const files = [];
        const started = Date.now();
        for (let n = 0; n < count; n += 1) {
          if (n > 0) await sleep(interval);
          files.push({ ...(await screenshot(false)), atMs: Date.now() - started });
        }
        done.frames = files;
        done.sheet = await contactSheet(files);
        break;
      }
      default:
        throw new Error('unknown action: ' + request.action);
    }
    return done;
  }

  /** The frames side by side in one picture (a scratch page of the same browser), so one image shows the motion. */
  async function contactSheet(files) {
    const cols = files.length <= 4 ? 2 : 3;
    const rows = Math.ceil(files.length / cols);
    const cellW = Math.floor(page.viewport.width / cols);
    const cellH = Math.floor(cellW * page.viewport.height / page.viewport.width);
    const { targetId } = await browser.cdp.send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await browser.cdp.send('Target.attachToTarget', { targetId, flatten: true });
    try {
      await browser.cdp.send('Page.enable', {}, sessionId);
      await browser.cdp.send('Emulation.setDeviceMetricsOverride', { width: cellW * cols, height: cellH * rows, deviceScaleFactor: 1, mobile: false }, sessionId);
      const { frameTree } = await browser.cdp.send('Page.getFrameTree', {}, sessionId);
      const cells = files.map((file) => '<img style="display:block;width:' + cellW + 'px;height:' + cellH + 'px" src="data:image/png;base64,' + readFileSync(path.resolve(root, file.path)).toString('base64') + '">').join('');
      const html = '<body style="margin:0"><div style="display:grid;grid-template-columns:repeat(' + cols + ',' + cellW + 'px)">' + cells + '</div></body>';
      await browser.cdp.send('Page.setDocumentContent', { frameId: frameTree.frame.id, html }, sessionId);
      await browser.cdp.send('Runtime.evaluate', { expression: 'Promise.all([...document.images].map((i) => i.decode()))', awaitPromise: true }, sessionId).catch(() => undefined);
      const shot = await browser.cdp.send('Page.captureScreenshot', { format: 'png' }, sessionId);
      const out = shotPath();
      const png = Buffer.from(shot.data, 'base64');
      writeFileSync(path.resolve(root, out), png);
      return { path: out, width: png.readUInt32BE(16), height: png.readUInt32BE(20), columns: cols };
    } finally {
      await browser.cdp.send('Target.closeTarget', { targetId }).catch(() => undefined);
    }
  }

  async function startServer(command, port) {
    if (devServer !== null && devServer.command === command && devServer.child.exitCode === null) return;
    if (devServer !== null && devServer.child.exitCode === null) { try { process.kill(-devServer.child.pid, 'SIGTERM'); } catch {} }
    const child = spawn('/bin/sh', ['-c', command], { cwd: root, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
    devServer = { command, child, output: '' };
    const keep = (chunk) => { devServer.output = (devServer.output + chunk.toString()).slice(-8000); };
    child.stdout.on('data', keep);
    child.stderr.on('data', keep);
    if (port === undefined) { await sleep(1500); return; }
    const until = Date.now() + 60000;
    while (Date.now() < until) {
      if (child.exitCode !== null || child.signalCode !== null) throw new Error('the server command ended (exit ' + child.exitCode + ') before it listened on port ' + port + ': ' + devServer.output.slice(-1500));
      const open = await new Promise((resolve) => {
        const probe = netConnect(port, '127.0.0.1');
        probe.once('connect', () => { probe.destroy(); resolve(true); });
        probe.once('error', () => resolve(false));
      });
      if (open) return;
      await sleep(250);
    }
    throw new Error('the server did not listen on port ' + port + ' within 60 s: ' + devServer.output.slice(-1500));
  }

  async function handle(request) {
    touch();
    if (request.op === 'ping') return { ok: true, open: page !== null, ...(await state()) };
    if (request.op === 'close') { setTimeout(() => shutdown(0), 50); return { ok: true, closed: true }; }
    if (request.op === 'open') {
      const target = resolveTarget(request.target, root);
      if (request.server !== undefined) await startServer(request.server, request.serverPort);
      let url = target.url;
      if (url === undefined) {
        fileServer ??= await serveProject(root);
        url = fileUrl(fileServer, root, target.file, target.suffix);
      }
      browser ??= await launchBrowser(egress);
      const viewport = viewportOf(request, page?.viewport ?? { width: 1280, height: 800, mobile: false });
      if (page === null) page = await openPageSession(browser.cdp, viewport, egress);
      else if (viewport !== page.viewport) {
        page.viewport = viewport;
        await browser.cdp.send('Emulation.setDeviceMetricsOverride', { width: viewport.width, height: viewport.height, deviceScaleFactor: 1, mobile: viewport.mobile }, page.sessionId);
      }
      await navigate(browser.cdp, page, url, request.settleMs ?? 300, 30000);
      const shot = request.screenshot === false ? undefined : await screenshot(request.fullPage);
      return { ok: true, ...(await state()), viewport: page.viewport, ...(shot ? { shot } : {}), server: serverState(), events: drainEvents() };
    }
    if (request.op === 'act') {
      if (page === null) return { ok: false, code: 'no_page', error: 'no page is open in this browser: open one first' };
      let done;
      try {
        done = await act(request);
      } catch (error) {
        return { ok: false, code: 'action_failed', error: error instanceof Error ? error.message : String(error), ...(await state()), events: drainEvents() };
      }
      if (request.settleMs !== undefined && request.settleMs > 0) await sleep(request.settleMs);
      const wantShot = request.screenshot ?? !['evaluate', 'console', 'frames'].includes(request.action);
      const shot = wantShot ? await screenshot(request.fullPage) : undefined;
      return { ok: true, ...(await state()), viewport: page.viewport, done, ...(shot ? { shot } : {}), server: serverState(), events: drainEvents() };
    }
    return { ok: false, code: 'bad_request', error: 'unknown op: ' + request.op };
  }

  try { rmSync(config.socket, { force: true }); } catch {}
  mkdirSync(path.dirname(path.resolve(root, config.socket)), { recursive: true });
  const server = createNetServer((connection) => {
    let buffer = '';
    connection.on('data', (chunk) => {
      buffer += chunk.toString();
      const end = buffer.indexOf('\n');
      if (end === -1) return;
      let request;
      try { request = JSON.parse(buffer.slice(0, end)); } catch { connection.end(JSON.stringify({ ok: false, code: 'bad_request', error: 'not JSON' }) + '\n'); return; }
      handle(request)
        .catch((error) => ({ ok: false, code: 'failed', error: error instanceof Error ? error.message : String(error), events: drainEvents() }))
        .then((reply) => connection.end(JSON.stringify(reply) + '\n'));
    });
    connection.on('error', () => undefined);
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(config.socket, resolve); });
  touch();
  process.stdout.write('browser session ready\n');
}

// Finds the element to act on, in the page: by CSS selector, else the visible element showing the text (an
// interactive one first, then the smallest that holds it). Scrolls it into view unless only looking.
const FIND_ELEMENT = String(function (selector, text, look) {
  const visible = (el) => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none'; };
  let el = null;
  if (selector !== null) {
    try { el = document.querySelector(selector); } catch { return { found: false, why: 'not a CSS selector: ' + selector }; }
    if (el === null) return { found: false, why: 'no element matches ' + selector };
  } else if (text !== null) {
    const want = String(text).trim().toLowerCase();
    const label = (e) => String(e.innerText ?? e.value ?? '').trim().toLowerCase() || String(e.getAttribute('aria-label') ?? e.getAttribute('title') ?? '').trim().toLowerCase();
    const interactive = [...document.querySelectorAll('button, a, [role=button], [role=link], [role=tab], [role=menuitem], [role=checkbox], [role=option], input[type=submit], input[type=button], input[type=checkbox], input[type=radio], label, summary, select, [onclick], [tabindex]')].filter(visible);
    el = interactive.find((e) => label(e) === want) ?? interactive.find((e) => label(e).includes(want)) ?? null;
    if (el === null) {
      const all = [...document.body.querySelectorAll('*')].filter((e) => visible(e) && String(e.innerText ?? '').toLowerCase().includes(want));
      el = all.length === 0 ? null : all[all.length - 1];
    }
    if (el === null) return { found: false, why: 'no visible element shows the text "' + text + '"' };
  } else return { found: false, why: 'give a selector, a text, or x and y' };
  if (!look) el.scrollIntoView({ block: 'center', inline: 'center' });
  const r = el.getBoundingClientRect();
  const name = el.tagName.toLowerCase() + (el.id ? '#' + el.id : '');
  const shown = String(el.innerText ?? el.value ?? '').trim().slice(0, 60);
  return { found: true, x: r.left + r.width / 2, y: r.top + r.height / 2, what: name + (shown ? ' "' + shown + '"' : '') };
});

async function call() {
  const input = JSON.parse(readFileSync(0, 'utf8'));
  const deadline = Date.now() + (input.waitMs ?? 0);
  const once = () => new Promise((resolve, reject) => {
    const socket = netConnect(input.socket);
    let buffer = '';
    socket.once('connect', () => socket.write(JSON.stringify(input.request) + '\n'));
    socket.on('data', (chunk) => { buffer += chunk.toString(); });
    socket.once('end', () => { try { resolve(JSON.parse(buffer.trim())); } catch { reject(new Error('the browser session answered nothing readable')); } });
    socket.once('error', reject);
  });
  for (;;) {
    try {
      process.stdout.write(JSON.stringify(await once()) + '\n');
      process.exit(0);
    } catch (error) {
      const gone = error && (error.code === 'ENOENT' || error.code === 'ECONNREFUSED');
      if (gone && Date.now() < deadline) { await sleep(150); continue; }
      process.stdout.write(JSON.stringify({ ok: false, code: gone ? 'no_session' : 'failed', error: error instanceof Error ? error.message : String(error) }) + '\n');
      process.exit(0);
    }
  }
}

const [mode, arg] = process.argv.slice(2);
if (mode === 'daemon') await daemon(arg).catch((error) => { process.stderr.write(String(error instanceof Error ? error.stack : error) + '\n'); process.exit(1); });
else if (mode === 'call') await call();
else { process.stderr.write('usage: browser.mjs daemon <config.json> | call\n'); process.exit(2); }
`;

export const BROWSER_HELPER_SOURCE = BROWSER_CORE + MAINS;
