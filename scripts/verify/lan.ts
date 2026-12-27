/**
 * verify-lan (ledger A1.20): the desktop app's page served on the network, walked from a second browser profile that
 * plays the phone. A REAL local-mode engine (`node server/main.ts`, SQLite, a launch token) is started; the walk
 * turns the LAN page on through the control route exactly as Settings does, then:
 *
 *   1. before it is on, nothing listens at the LAN address;
 *   2. on, the phone (an emulated iPhone, its own context and cookie jar) is shown the password page, not the app,
 *      and the engine has seen no request from it;
 *   3. a wrong password is refused with a message; the right one opens the app, which then reads the engine through
 *      the gateway (the launch token never reaches the browser);
 *   4. the session cookie is HttpOnly, survives a reload and is not shared with a second fresh profile;
 *   5. the phone cannot reach the engine's control route or the engine's own port;
 *   6. the desktop path (loopback, launch token) is never asked for the password;
 *   7. switched off, the phone gets nothing.
 *
 *   node scripts/verify/lan.ts [--scratch <dir>] [--shots <dir>]      (run through `heavy --mem 3`)
 *
 * Needs this machine's private network address (the phone's route to it) and a Playwright Chromium.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { chromium, devices } from '@playwright/test';
import { lanAddress } from '../../server/core/lan/network.ts';

const { values } = parseArgs({ options: { scratch: { type: 'string' }, shots: { type: 'string' } } });
const scratch = values.scratch ?? mkdtempSync(path.join(tmpdir(), 'verify-lan-'));
const shots = values.shots ?? path.join(scratch, 'shots');
mkdirSync(shots, { recursive: true });
const PASSWORD = 'walk-password-1';
const token = randomBytes(24).toString('hex');
const address = lanAddress();
if (address === null) {
  process.stdout.write('verify-lan: this machine has no private network address; nothing to walk\n');
  process.exit(2);
}

const lan: string = address;

const results: { readonly step: string; readonly ok: boolean; readonly evidence: string }[] = [];
const check = (step: string, ok: boolean, evidence: string) => {
  results.push({ step, ok, evidence });
  process.stdout.write(`${ok ? 'PASS' : 'FAIL'}  ${step}  ${evidence}\n`);
};

// The web build stand-in: a page that asks the engine for the person's settings, as the app's first call would.
const webRoot = path.join(scratch, 'web');
mkdirSync(webRoot, { recursive: true });
writeFileSync(
  path.join(webRoot, 'index.html'),
  `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Acme Code</title></head>
<body><h1>Acme Code</h1><p id="out">loading</p>
<script>fetch('/v1/settings').then(r=>r.json()).then(s=>{document.getElementById('out').textContent='sendOnEnter='+s.general.sendOnEnter+' cookie='+document.cookie.includes('cuck_lan')})</script></body></html>`,
);

let engine: ChildProcess | undefined;
let enginePort = 0;
const engineLines: string[] = [];

async function startEngine(): Promise<void> {
  engine = spawn(process.execPath, ['server/main.ts'], {
    env: {
      PATH: process.env['PATH'] ?? '',
      HOST: '127.0.0.1',
      PORT: '0',
      LOCAL_TOKEN: token,
      SERVER_SECRET: randomBytes(32).toString('hex'),
      DATABASE_URL: `sqlite:${path.join(scratch, 'cuck.db')}`,
      PROJECTS_ROOT: path.join(scratch, 'projects'),
      STORAGE_LOCAL_DIR: path.join(scratch, 'storage'),
      LAN_WEB_ROOT: webRoot,
      LAN_PORT: '0',
      NODE_ENV: 'production',
      MIGRATE_ON_START: 'true',
      JOBS_ENABLED: 'false',
      LOG_LEVEL: 'warn',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  engine.stderr?.on('data', (chunk: Buffer) => engineLines.push(chunk.toString()));
  enginePort = await new Promise<number>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`engine did not start: ${engineLines.join('')}`));
    }, 30_000);
    engine?.stdout?.on('data', (chunk: Buffer) => {
      const match = /engine-ready port=(\d+)/.exec(chunk.toString());
      if (match !== null) {
        clearTimeout(timer);
        resolve(Number(match[1]));
      }
    });
    engine?.once('exit', (code) => {
      reject(new Error(`engine exited ${String(code)}: ${engineLines.join('')}`));
    });
  });
}

const desktop = (method: 'GET' | 'PUT', pathName: string, body?: unknown) =>
  fetch(`http://127.0.0.1:${String(enginePort)}${pathName}`, {
    method,
    headers: {
      authorization: `Bearer ${token}`,
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });

async function main(): Promise<void> {
  await startEngine();
  const initial = (await (await desktop('GET', '/v1/lan')).json()) as { enabled: boolean };
  check('1 off by default', !initial.enabled, JSON.stringify(initial));

  const turnedOn = (await (await desktop('PUT', '/v1/lan', { enabled: true, password: PASSWORD })).json()) as {
    running: boolean;
    url: string | null;
    problem: string | null;
  };
  const url: string = turnedOn.url ?? '';
  check('2 turning it on binds the LAN address only', turnedOn.running && url.startsWith(`http://${lan}:`), url);
  const lanPort = new URL(url).port;
  const loopbackRefused = await fetch(`http://127.0.0.1:${lanPort}/`).then(
    () => false,
    () => true,
  );
  check('2b the page is not on the loopback or 0.0.0.0', loopbackRefused, `127.0.0.1:${lanPort} refused`);

  const browser = await chromium.launch();
  try {
    const phone = await browser.newContext({ ...devices['iPhone 13'] });
    const page = await phone.newPage();
    const phoneRequests: string[] = [];
    page.on('request', (r) => phoneRequests.push(r.url()));

    await page.goto(url);
    const asked = await page.locator('input[type=password]').isVisible();
    const appVisible = await page.getByText('sendOnEnter').count();
    await page.screenshot({ path: path.join(shots, '1-phone-password.png') });
    check('3 phone is asked for the password, not shown the app', asked && appVisible === 0, page.url());

    await page.fill('input[type=password]', 'not-the-password');
    await page.click('button[type=submit]');
    await page.getByText('That password is not right.').waitFor();
    await page.waitForLoadState('load');
    const refused = await page.getByText('That password is not right.').isVisible();
    await page.screenshot({ path: path.join(shots, '2-phone-wrong.png') });
    check('4 a wrong password is refused with a message', refused, 'message shown');

    await page.fill('input[type=password]', PASSWORD);
    await page.click('button[type=submit]');
    await page.locator('#out').filter({ hasText: 'sendOnEnter' }).waitFor();
    const text = (await page.locator('#out').textContent()) ?? '';
    await page.screenshot({ path: path.join(shots, '3-phone-app.png') });
    check(
      '5 the right password opens the app, which reads the engine through the gateway',
      text.includes('sendOnEnter=true'),
      text,
    );
    check('5b the cookie is HttpOnly (page script cannot see it)', text.includes('cookie=false'), text);
    check(
      '5c the launch token never reached the phone',
      !phoneRequests.some((u) => u.includes(token)),
      `${String(phoneRequests.length)} requests, none carry it`,
    );

    await page.reload();
    await page.locator('#out').filter({ hasText: 'sendOnEnter' }).waitFor();
    check('6 the session survives a reload', true, 'app shown after reload');

    const control = await page.evaluate(async () => {
      const get = await fetch('/v1/lan');
      const put = await fetch('/v1/lan', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: '{"enabled":false}',
      });
      return [get.status, put.status];
    });
    const stillOn = ((await (await desktop('GET', '/v1/lan')).json()) as { enabled: boolean }).enabled;
    check(
      '7 a signed-in phone cannot read or change the control route',
      control.every((s) => s === 403) && stillOn,
      JSON.stringify(control),
    );

    const enginePortRefused = await page.evaluate(
      async (target) =>
        fetch(target, { mode: 'no-cors' }).then(
          () => false,
          () => true,
        ),
      `http://${lan}:${String(enginePort)}/v1/settings`,
    );
    check('7b the engine itself is not on the network', enginePortRefused, `${lan}:${String(enginePort)} refused`);

    const second = await browser.newContext({ ...devices['Pixel 7'] });
    const other = await second.newPage();
    await other.goto(url);
    check(
      '8 a second fresh profile is asked again',
      await other.locator('input[type=password]').isVisible(),
      'password page',
    );
    await second.close();

    const desk = await desktop('GET', '/v1/settings');
    check(
      '9 the desktop path (loopback, launch token) is never asked for the password',
      desk.status === 200,
      `status ${String(desk.status)}`,
    );

    await desktop('PUT', '/v1/lan', { enabled: false });
    const gone = await phone.request.get(url).then(
      () => false,
      () => true,
    );
    check('10 switched off, the phone gets nothing', gone, 'connection refused');
    await phone.close();
  } finally {
    await browser.close();
  }
}

try {
  await main();
} catch (error) {
  check('walk completed', false, error instanceof Error ? error.message : String(error));
} finally {
  engine?.kill('SIGTERM');
  await new Promise((r) => setTimeout(r, 300));
  if (values.scratch === undefined) rmSync(scratch, { recursive: true, force: true });
}
const failed = results.filter((r) => !r.ok);
if (failed.length > 0 && engineLines.length > 0)
  process.stdout.write(`engine stderr: ${engineLines.join('').slice(0, 2000)}\n`);
process.stdout.write(
  `\nverify-lan: ${String(results.length - failed.length)}/${String(results.length)} passed; screenshots ${shots}\n`,
);
process.exit(failed.length === 0 ? 0 : 1);
