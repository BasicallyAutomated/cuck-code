/**
 * verify-claude-sign-in-proxy (ledger A4e.5, 2026-11-24): Settings › Claude Code accounts › Sign in, walked in a real browser through the LAN page against a REAL
 * local-mode engine (`cuck serve --lan`, SQLite, its own app folder).
 *
 * Claude Code is a STAND-IN (`CLAUDE_CODE_BINARY`), written to behave like an Ink program at its sign-in prompt as far
 * as can be found out without running the real one: raw mode, a hidden cursor, colours, the frame redrawn on every key
 * (Ink's log-update: erase the old frame line by line, counting the lines it wrote), every line wrapped at the TTY's
 * width (Ink's layout) and drawn again when the TTY is resized (SIGWINCH), the link coloured and written in two halves,
 * a "Frame <n>" line on top of each frame (so a frame left behind on the page's terminal can be told from the live
 * one), the prompt (the text reported in
 * anthropics/claude-code#47745), Enter only as a chunk that is exactly "\r" (Ink's own key parsing: "code\r" in one
 * chunk is text, not Enter), success "Login successful." and failure. The real binary never
 * runs and nothing signs in anywhere. Its exact wording is NOT known to match.
 *
 *   1. the card shows no terminal by default (it is under "Show the terminal");
 *   2. opens exactly the link the stand-in printed (wrapped, split across writes);
 *   3. the link is shown as text, exactly;
 *   4. Ctrl+V in the code field fills it (a native field's own paste);
 *   5. Send: the stand-in read exactly the code, as typed keys then Enter; the card says signed in;
 *   6. the badge says signed in (the stand-in's `auth status`);
 *   7. a wrong code: the card says it failed;
 *   8. Try again opens a new sign-in, and text inserted with no key (a right click's Paste, a phone keyboard) fills the
 *      field and signs in;
 *   9. the stand-in's TTY was 1000 columns wide (the link is printed unwrapped by the real Ink);
 *  10. "Show the terminal" resizes the TTY to the page terminal's width (`stty -F` on script(1)'s TTY), and the
 *      program's redraws then leave no frame behind: after keys typed in the terminal, every frame line it shows is
 *      the live frame's or one drawn before the resize, and the terminal holds as many lines as before them, give or
 *      take the frame's own growth (a redraw counted at another width leaves lines behind on every key);
 *  11. at that width the card still shows the link exactly (joined back from the rows Ink wrapped it over, or kept as
 *      it was: a piece of it never replaces it) and a code sent from the card signs in.
 *
 *   node scripts/verify/claude-sign-in-proxy.ts [--web-root dist/tauri] [--scratch <dir>] [--browser chromium|firefox|webkit]
 *   (through the memory gate: `heavy --mem 4`; the web build first: `pnpm build:tauri`)
 */
import { spawn } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { chromium, firefox, webkit, type Locator } from '@playwright/test';
import { envName } from '../../packages/cli/src/brand.ts';

const ROOT = path.resolve(import.meta.dirname, '../..');
const { values } = parseArgs({
  options: { 'web-root': { type: 'string' }, scratch: { type: 'string' }, browser: { type: 'string' } },
});
const webRoot = path.resolve(values['web-root'] ?? path.join(ROOT, 'dist/tauri'));
if (!existsSync(path.join(webRoot, 'index.html'))) {
  process.stdout.write(`verify-claude-sign-in-proxy: no web build at ${webRoot} (pnpm build:tauri)\n`);
  process.exit(2);
}
const scratch = values.scratch ?? mkdtempSync(path.join(tmpdir(), 'verify-claude-sign-in-proxy-'));
const appDir = path.join(scratch, 'app');
mkdirSync(appDir, { recursive: true });
const PASSWORD = 'walk-password-1';
async function freePair(): Promise<number> {
  const free = (port: number): Promise<boolean> =>
    new Promise((resolve) => {
      const server = createServer();
      server.once('error', () => {
        resolve(false);
      });
      server.listen(port, '127.0.0.1', () => {
        server.close(() => {
          resolve(true);
        });
      });
    });
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const port = 40_000 + 2 * Math.floor(Math.random() * 10_000);
    if ((await free(port)) && (await free(port + 1))) return port;
  }
  throw new Error('no free port pair');
}
const PORT = await freePair();
const BASE = `https://127.0.0.1:${String(PORT)}`;

/** The link the stand-in prints: Claude Code's shape (claude.ai OAuth, PKCE), on a host that answers nothing here. */
const LINK =
  'https://claude.ai/oauth/authorize?code=true&client_id=00000000-0000-4000-8000-000000000000&response_type=code' +
  '&redirect_uri=https%3A%2F%2Fplatform.claude.com%2Foauth%2Fcode%2Fcallback&scope=org%3Acreate_api_key+user%3Aprofile' +
  '+user%3Ainference&code_challenge=VERIFYchallengeVERIFYchallengeVERIFYchall&code_challenge_method=S256' +
  '&state=VERIFYstateVERIFYstateVERIFYstateVERIFYst';
/** The code it accepts (`<code>#<state>`, as Anthropic's page shows it). */
const GOOD_CODE = 'VerifyCode-123_abc.~XYZ#VERIFYstateVERIFYstate';

const standIn = path.join(scratch, 'fake-claude-login.mjs');
writeFileSync(
  standIn,
  `import { appendFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
const ESC = '\\u001b';
const LINK = ${JSON.stringify(LINK)};
const GOOD = ${JSON.stringify(GOOD_CODE)};
const config = process.env.CLAUDE_CONFIG_DIR ?? '.';
writeFileSync(path.join(config, 'standin-cols'), String(process.stdout.columns ?? 0));
const log = (line) => appendFileSync(path.join(config, 'standin-keys'), line + '\\n');
if (process.stdin.isTTY) process.stdin.setRawMode(true);
process.stdin.resume();
const cols = () => process.stdout.columns || 80;
// Ink's layout: words wrapped at the width, a word longer than it (the link) broken hard.
const wrapText = (text) => {
  const width = cols();
  const rows = [];
  let row = '';
  for (const word of text.split(' ')) {
    const next = row === '' ? word : row + ' ' + word;
    if (next.length <= width) { row = next; continue; }
    if (row !== '') rows.push(row);
    row = word;
    while (row.length > width) { rows.push(row.slice(0, width)); row = row.slice(width); }
  }
  rows.push(row);
  return rows;
};
// Ink colours each wrapped line on its own (the colour is closed before every line break).
const coloured = (text, open, close) => wrapText(text).map((row) => open + row + close).join('\\n');
let input = '';
let drawn = 0;
let frames = 0;
const frame = () =>
  'Frame ' + String((frames += 1)) + '\\n' +
  coloured("Browser didn't open? Use the url below to sign in:", ESC + '[38;2;215;119;87m', ESC + '[39m') + '\\n\\n' +
  coloured(LINK, ESC + '[36m', ESC + '[39m') + '\\n\\n' +
  coloured('Paste code here if prompted > ' + input, ESC + '[1m', ESC + '[22m');
const erase = (lines) => (lines === 0 ? '' : (ESC + '[2K' + ESC + '[1A').repeat(lines - 1) + ESC + '[2K' + ESC + '[G');
const render = () => {
  const text = frame();
  process.stdout.write(erase(drawn) + text);
  drawn = text.split('\\n').length;
};
process.stdout.on('resize', () => {
  writeFileSync(path.join(config, 'standin-resized'), String(cols()));
  render();
});
process.stdout.write(ESC + '[?25l');
// The first frame in two writes, cut in the middle of the link.
const first = frame();
const cut = first.indexOf(LINK.slice(0, 20)) + 150;
process.stdout.write(first.slice(0, cut));
setTimeout(() => {
  process.stdout.write(first.slice(cut));
  drawn = first.split('\\n').length;
}, 300);
process.stdin.on('data', (buffer) => {
  const chunk = buffer.toString('utf8');
  log(JSON.stringify(chunk.length === 1 ? 'key' : 'chunk:' + chunk.length));
  // Ink: Enter is a chunk that is exactly "\\r"; anything else is text (a "\\r" inside it is not Enter).
  if (chunk === '\\r') {
    process.stdout.write('\\r\\n');
    if (input === GOOD) {
      writeFileSync(path.join(config, 'standin-signed-in'), 'yes');
      process.stdout.write(ESC + '[32m' + 'Login successful.' + ESC + '[39m\\r\\n' + ESC + '[?25h');
      process.stdout.write('GOT-CODE-LENGTH[' + input.length + ']\\r\\n');
      setTimeout(() => process.exit(0), 50);
    } else {
      process.stdout.write(ESC + '[31m' + 'OAuth error: Invalid code' + ESC + '[39m\\r\\n' + ESC + '[?25h');
      setTimeout(() => process.exit(1), 50);
    }
    return;
  }
  if (chunk === '\\u007f') input = input.slice(0, -1);
  else for (const char of chunk) if (char >= ' ' && char !== '\\u007f') input += char;
  render();
});
`,
);
const binary = path.join(scratch, 'fake-claude.sh');
writeFileSync(
  binary,
  `#!/bin/sh
case "$1" in --version) echo "9.9.9 (Claude Code)"; exit 0;; esac
if [ "$1" = auth ] && [ "$2" = status ]; then
  if [ -f "$CLAUDE_CONFIG_DIR/standin-signed-in" ]; then echo '{"loggedIn":true}'; exit 0; fi
  echo '{"loggedIn":false}'; exit 1
fi
if [ "$1" = auth ] && [ "$2" = login ]; then exec '${process.execPath}' '${standIn}'; fi
if [ "$1" = auth ] && [ "$2" = logout ]; then rm -f "$CLAUDE_CONFIG_DIR/standin-signed-in"; echo "Successfully logged out from your Anthropic account."; exit 0; fi
exit 0
`,
);
chmodSync(binary, 0o755);

const engine = spawn(
  process.execPath,
  [path.join(ROOT, 'packages/cli/src/cli.ts'), 'serve', '--lan', '--web-root', webRoot, '--password-stdin'],
  {
    cwd: ROOT,
    env: {
      ...process.env,
      [envName('APP_DIR')]: appDir,
      LAN_WEB_ROOT: webRoot,
      LAN_BIND: '127.0.0.1',
      LAN_PORT: String(PORT),
      LAN_PREVIEW_PORT: String(PORT + 1),
      LOCAL_VAULT_STORE: 'file',
      LOCAL_SANDBOX: 'off',
      CLAUDE_CODE_BINARY: binary,
    },
    stdio: ['pipe', 'pipe', 'pipe'],
  },
);
engine.stdin.end(PASSWORD);
let engineLog = '';
engine.stdout.on('data', (chunk: Buffer) => (engineLog += chunk.toString()));
engine.stderr.on('data', (chunk: Buffer) => (engineLog += chunk.toString()));

const results: { readonly name: string; readonly ok: boolean; readonly detail: string }[] = [];
const check = (name: string, ok: boolean, detail = ''): void => {
  results.push({ name, ok, detail });
  process.stdout.write(`${ok ? 'PASS' : 'FAIL'} ${name}${detail === '' ? '' : `: ${detail}`}\n`);
};

async function waitForEngine(): Promise<void> {
  for (let i = 0; i < 120; i += 1) {
    if (engineLog.includes(`:${String(PORT)}`)) return;
    if (engine.exitCode !== null) break;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`the engine did not start:\n${engineLog}`);
}

/** A file the stand-in wrote in the account's config folder (somewhere under the app folder). */
function standInFile(name: string): string | null {
  const walk = (dir: string): string | null => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isFile() && entry.name === name) return full;
      if (entry.isDirectory()) {
        const found = walk(full);
        if (found !== null) return found;
      }
    }
    return null;
  };
  const found = walk(appDir);
  return found === null ? null : readFileSync(found, 'utf8');
}

const browserName = values.browser === 'firefox' ? 'firefox' : values.browser === 'webkit' ? 'webkit' : 'chromium';
const browser = await (browserName === 'firefox' ? firefox : browserName === 'webkit' ? webkit : chromium).launch();
try {
  await waitForEngine();
  const context = await browser.newContext({
    ignoreHTTPSErrors: true, // A phone's width unless SIGNIN_PHONE=0 (Settings and the dialog are then whole screens).
    viewport: process.env['SIGNIN_PHONE'] === '0' ? { width: 1440, height: 900 } : { width: 390, height: 844 },
  });
  if (browserName === 'chromium') await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const page = await context.newPage();
  // The external-link opener: the page asks the platform, which opens a new window (the web build's openExternal).
  const opened: string[] = [];
  await page.addInitScript(
    `window.__opened = []; window.open = (url) => { window.__opened.push(String(url)); return null; };`,
  );
  const login = await page.request.post(`${BASE}/__lan/login`, {
    data: { password: PASSWORD },
    headers: { origin: BASE },
  });
  if (!login.ok()) throw new Error(`the page refused the password: ${String(login.status())}`);
  const created = await page.request.post(`${BASE}/v1/ai-accounts`, {
    data: { label: 'Walk subscription', vendor: 'anthropic', scope: 'person', kind: 'claude-subscription' },
    headers: { origin: BASE },
  });
  if (!created.ok()) throw new Error(`no account: ${String(created.status())} ${await created.text()}`);

  await page.goto(`${BASE}/`);
  const profile = page
    .locator('[data-ui="nav-action"], [data-ui="avatar-button"]')
    .filter({ visible: true })
    .filter({ has: page.locator('[data-ui="avatar"]') });
  await profile.waitFor({ timeout: 60_000 }).catch(async (error: unknown) => {
    await page.screenshot({ path: path.join(scratch, 'no-profile.png') });
    throw error;
  });
  await page
    .getByRole('button', { name: /skip tour/i })
    .click({ timeout: 5_000 })
    .catch(() => undefined);
  await profile.first().click();
  await page.getByRole('menuitem', { name: /settings/i }).click();
  // Settings groups its sections (General, AI accounts & models, …): Claude Code accounts is under AI accounts.
  await page
    .getByText(/AI accounts & models/i)
    .first()
    .click()
    .catch(() => undefined);
  await page
    .getByText(/Claude Code accounts/i)
    .first()
    .click()
    .catch(async (error: unknown) => {
      await page.screenshot({ path: path.join(scratch, 'no-claude-section.png') });
      throw error;
    });
  await page
    .getByRole('button', { name: /^Sign in/ })
    .first()
    .click();
  const dialog = page.getByRole('dialog', { name: /Sign .* in/ });

  const begin = async (): Promise<Locator> => {
    await dialog.getByRole('button', { name: /Start Claude Code/ }).click();
    const field = dialog.getByRole('textbox', { name: /Paste the code from the sign-in page/ });
    await field.waitFor({ timeout: 20_000 });
    return field;
  };
  const field = await begin();
  check(
    '1. no terminal on the card until it is asked for',
    (await dialog.locator('[data-ui="terminal"]').count()) === 0 &&
      (await dialog.getByRole('button', { name: /Show the terminal/ }).count()) === 1,
  );

  await dialog.getByRole('button', { name: /Open the sign-in page/ }).click();
  await page.waitForTimeout(300);
  opened.push(...(await page.evaluate<string[]>('window.__opened')));
  check(
    '2. "Open the sign-in page" opens exactly the printed link',
    opened.at(-1) === LINK,
    opened.at(-1) ?? 'nothing',
  );

  const shownLink = await dialog.getByRole('textbox', { name: /Sign-in link/ }).inputValue();
  check('3. the link is shown as text, exactly', shownLink === LINK, shownLink.slice(0, 80));

  await page.screenshot({ path: path.join(scratch, `waiting-${browserName}.png`), fullPage: true });
  const setClipboard = (text: string): Promise<unknown> =>
    page.evaluate(`navigator.clipboard.writeText(${JSON.stringify(text)})`);
  await field.click();
  await setClipboard(GOOD_CODE);
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+V' : 'Control+V');
  const pasted = await field.inputValue();
  check('4. Ctrl+V in the code field fills it', pasted === GOOD_CODE, JSON.stringify(pasted));
  if (pasted !== GOOD_CODE) await field.fill(GOOD_CODE); // so the checks below still stand on their own

  await dialog.getByRole('button', { name: /Send the code/ }).click();
  const signedIn = dialog.getByText('Claude Code signed this account in', { exact: false });
  const okShown = await signedIn
    .waitFor({ timeout: 20_000 })
    .then(() => true)
    .catch(() => false);
  const keys = (standInFile('standin-keys') ?? '').trim().split('\n');
  check(
    '5. the stand-in read exactly the code as typed keys, then Enter; the card says signed in',
    okShown && keys.length === GOOD_CODE.length + 1 && keys.every((line) => line === '"key"'),
    `card ${okShown ? 'signed in' : 'not signed in'}; ${String(keys.length)} reads, ${keys.filter((line) => line !== '"key"').join(',') || 'all single keys'}`,
  );
  const badge = await dialog
    .getByText('On this machine: Signed in')
    .waitFor({ timeout: 10_000 })
    .then(() => true)
    .catch(() => false);
  check('6. the badge says signed in (Claude Code’s own auth status)', badge);

  // 7. A wrong code.
  const second = await begin();
  await second.fill('wrong-code#nope');
  await dialog.getByRole('button', { name: /Send the code/ }).click();
  const failed = await dialog
    .getByText('The sign-in didn’t finish')
    .first()
    .waitFor({ timeout: 20_000 })
    .then(() => true)
    .catch(() => false);
  check('7. a wrong code: the card says it failed', failed);

  // 8. Try again, and keyless text into the field.
  await dialog.getByRole('button', { name: /Try again/ }).click();
  const third = dialog.getByRole('textbox', { name: /Paste the code from the sign-in page/ });
  await third.waitFor({ timeout: 20_000 });
  await third.focus();
  await page.keyboard.insertText(`  ${GOOD_CODE}  `);
  await dialog.getByRole('button', { name: /Send the code/ }).click();
  const again = await signedIn
    .waitFor({ timeout: 20_000 })
    .then(() => true)
    .catch(() => false);
  check('8. Try again starts over, and keyless (inserted) text signs in', again);

  const cols = standInFile('standin-cols');
  check('9. the sign-in TTY is 1000 columns wide', cols === '1000', String(cols));
  await page.screenshot({ path: path.join(scratch, `signed-in-${browserName}.png`), fullPage: true });

  // 10. The fallback terminal, shown: the TTY takes its width, and redraws leave nothing behind.
  const fourth = await begin();
  await dialog.getByRole('button', { name: /Show the terminal/ }).click();
  const terminal = dialog.locator('[data-ui="terminal"]');
  const rows = terminal.locator('.xterm-rows');
  await rows.getByText('Paste code here').first().waitFor({ timeout: 20_000 });
  // On screen: xterm stops drawing its rows while it is scrolled out of view, so what they say would be stale.
  await terminal.scrollIntoViewIfNeeded();
  let resized: string | null = null;
  for (let i = 0; i < 40 && resized === null; i += 1) {
    resized = standInFile('standin-resized');
    if (resized === null) await page.waitForTimeout(250);
  }
  // The frames drawn before the resize, then keys typed (and rubbed out) in the terminal: each one a redraw.
  await page.waitForTimeout(500);
  const framesAt = async (): Promise<number[]> =>
    [...(await rows.innerText()).replaceAll('\u00a0', ' ').matchAll(/Frame (\d+)/g)].map((m) => Number(m[1]));
  // How many lines the terminal holds, scrollback included: its rows times the scrollbar track over the slider
  // (xterm 6 draws its own scrollbar; with no scrollback the slider fills the track).
  // (The scripts compile without the DOM library: what is read of the page is typed here.)
  interface Box {
    readonly offsetHeight: number;
    querySelector(selector: string): Box | null;
    querySelectorAll(selector: string): { readonly length: number };
  }
  const bufferLines = (): Promise<number> =>
    terminal.locator('.xterm').evaluate((element) => {
      const root = element as unknown as Box;
      const rows = root.querySelectorAll('.xterm-rows > div').length;
      const track = root.querySelector('.xterm-scrollable-element > .scrollbar.vertical');
      const trackHeight = track?.offsetHeight ?? 0;
      const sliderHeight = track?.querySelector('.slider')?.offsetHeight ?? 0;
      if (rows === 0) return -1;
      if (trackHeight === 0 || sliderHeight === 0 || sliderHeight >= trackHeight) return rows;
      return Math.round((rows * trackHeight) / sliderHeight);
    });
  // The redraw at the new width has reached the page's terminal (a frame after the first).
  let before = 0;
  for (let i = 0; i < 40 && before < 2; i += 1) {
    before = Math.max(0, ...(await framesAt()));
    if (before < 2) await page.waitForTimeout(250);
  }
  const linesBefore = await bufferLines();
  // A frame that grows by a line (the typed keys wrap the prompt) pushes the screen up by it, as in any terminal; a
  // redraw counted at another width leaves the old frame's lines behind on every key (tens of lines over 8 keys).
  const FRAME_GROWTH = 3;
  await terminal.locator('.xterm-screen').click();
  for (const key of ['a', 'b', 'c', 'd', 'Backspace', 'Backspace', 'Backspace', 'Backspace']) {
    await page.keyboard.press(key);
    await page.waitForTimeout(150);
  }
  await page.waitForTimeout(500);
  const shownFrames = await framesAt();
  const live = Math.max(0, ...shownFrames);
  const leftBehind = shownFrames.filter((n) => n !== live && n >= before);
  const linesAfter = await bufferLines();
  await page.screenshot({ path: path.join(scratch, `terminal-${browserName}.png`), fullPage: true });
  check(
    '10. "Show the terminal" resizes the TTY to its width, and redraws leave no frame behind',
    resized !== null &&
      Number(resized) < 1000 &&
      live > before &&
      leftBehind.length === 0 &&
      linesBefore > 0 &&
      linesAfter - linesBefore <= FRAME_GROWTH,
    `resized to ${String(resized)}; frames shown ${shownFrames.join(',')} (live ${String(live)}, drawn after the resize: ${String(before)}); terminal lines ${String(linesBefore)} before 8 redraws, ${String(linesAfter)} after`,
  );

  // 11. At that width the card still reads the link, and a code from the card signs in.
  await page.waitForTimeout(1_500); // the card asks again after output (and on its poll)
  const narrowLink = await dialog.getByRole('textbox', { name: /Sign-in link/ }).inputValue();
  await fourth.fill(GOOD_CODE);
  await dialog.getByRole('button', { name: /Send the code/ }).click();
  const narrowSignedIn = await signedIn
    .waitFor({ timeout: 20_000 })
    .then(() => true)
    .catch(() => false);
  check(
    '11. at the terminal’s width the card shows the link exactly, and a code sent from it signs in',
    narrowLink === LINK && narrowSignedIn,
    `${narrowLink === LINK ? 'link exact' : `link ${narrowLink.slice(-40)}`}; ${narrowSignedIn ? 'signed in' : 'not signed in'}`,
  );
} catch (error) {
  // A page with no proxy card (the old terminal-only card) stops the walk: that is a failure, not a crash.
  check('the walk finished', false, error instanceof Error ? (error.message.split('\n')[0] ?? '') : String(error));
} finally {
  await browser.close();
  engine.kill('SIGTERM');
  await new Promise((resolve) => engine.once('exit', resolve));
  if (values.scratch === undefined) rmSync(scratch, { recursive: true, force: true });
}

const failedCount = results.filter((result) => !result.ok).length;
process.stdout.write(
  `verify-claude-sign-in-proxy (${browserName}): ${String(results.length - failedCount)}/${String(results.length)} passed\n`,
);
process.exit(failedCount === 0 ? 0 : 1);
