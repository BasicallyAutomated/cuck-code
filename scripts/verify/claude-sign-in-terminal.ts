/**
 * verify-claude-sign-in-terminal (ledger A4e.5, 2026-11-23): Settings › Claude Code accounts › Sign in, walked in a real browser
 * through the LAN page against a REAL local-mode engine (`cuck serve --lan`, SQLite, its own app folder). Claude Code is
 * a STAND-IN (`CLAUDE_CODE_BINARY`): a script that answers `--version` and `auth status`, and for `auth login` prints a
 * fake sign-in address and reads the code the way Claude Code's `auth login` does (node:readline on the TTY, raw mode,
 * the prompt). The real binary never runs and nothing signs in anywhere.
 *
 *   1. the terminal is folded away on the card (since 2026-11-24 the card proxies it: scripts/verify/
 *      claude-sign-in-proxy.ts) and "Show the terminal" shows it;
 *   2. typed keys reach the program;
 *   3. Ctrl+V pastes the clipboard (it used to reach the program as ^V, which pastes nothing);
 *   4. Ctrl+Shift+V and Shift+Insert paste too;
 *   5. text inserted with no key (an input method's commit, a phone keyboard) reaches it (screen-reader mode used to
 *      drop it);
 *   6. Enter: the stand-in reports exactly what it read.
 *
 *   node scripts/verify/claude-sign-in-terminal.ts [--web-root dist/tauri] [--scratch <dir>] [--browser chromium|firefox]
 *   (through the memory gate: `heavy --mem 4`; the web build first: `pnpm build:tauri`)
 */
import { spawn } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { chromium, firefox, type Page } from '@playwright/test';
import { envName } from '../../packages/cli/src/brand.ts';

const ROOT = path.resolve(import.meta.dirname, '../..');
const { values } = parseArgs({
  options: { 'web-root': { type: 'string' }, scratch: { type: 'string' }, browser: { type: 'string' } },
});
const webRoot = path.resolve(values['web-root'] ?? path.join(ROOT, 'dist/tauri'));
if (!existsSync(path.join(webRoot, 'index.html'))) {
  process.stdout.write(`verify-claude-sign-in-terminal: no web build at ${webRoot} (pnpm build:tauri)\n`);
  process.exit(2);
}
const scratch = values.scratch ?? mkdtempSync(path.join(tmpdir(), 'verify-claude-sign-in-'));
const appDir = path.join(scratch, 'app');
mkdirSync(appDir, { recursive: true });
const PASSWORD = 'walk-password-1';
/** A free pair (the page and its preview origin): `LAN_PORT` and `LAN_PREVIEW_PORT`. */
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

// The stand-in: Claude Code's own `auth login` input, nothing else of it.
const reader = path.join(scratch, 'fake-claude-login.mjs');
writeFileSync(
  reader,
  `import { createInterface } from 'node:readline';
const tty = Boolean(process.stdin.isTTY && process.stdout.isTTY);
const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: tty, prompt: '' });
rl.on('line', (line) => { process.stdout.write('\\nGOT-CODE[' + line.trim() + ']\\n'); rl.close(); process.exit(0); });
process.stdout.write("Opening browser to sign in\\u2026\\nIf the browser didn't open, visit:\\nhttps://example.invalid/oauth/authorize?verify=1\\n");
rl.setPrompt('Paste code here if prompted > ');
process.stdout.write(rl.getPrompt());
`,
);
const binary = path.join(scratch, 'fake-claude.sh');
writeFileSync(
  binary,
  `#!/bin/sh
case "$1" in --version) echo "9.9.9 (Claude Code)"; exit 0;; esac
if [ "$1" = auth ] && [ "$2" = status ]; then echo '{"loggedIn":false}'; exit 1; fi
if [ "$1" = auth ] && [ "$2" = login ]; then exec '${process.execPath}' '${reader}'; fi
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

/** The terminal's input actions as they leave the page (what the engine is sent). */
function inputsOf(page: Page): string[] {
  const sent: string[] = [];
  page.on('websocket', (socket) => {
    socket.on('framesent', ({ payload }) => {
      const frame = JSON.parse(String(payload)) as { action?: { type?: string; data?: string } };
      if (frame.action?.type === 'code.terminal.input') sent.push(frame.action.data ?? '');
    });
  });
  return sent;
}

const browserName = values.browser === 'firefox' ? 'firefox' : 'chromium';
const browser = await (browserName === 'firefox' ? firefox : chromium).launch();
try {
  await waitForEngine();
  const context = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1440, height: 900 } });
  if (browserName === 'chromium') await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const page = await context.newPage();
  const sent = inputsOf(page);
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
  const skip = page.getByRole('button', { name: /skip tour/i });
  await skip.click({ timeout: 5_000 }).catch(() => undefined);
  await page
    .locator('[data-ui="nav-action"], [data-ui="avatar-button"]')
    .filter({ visible: true })
    .filter({ has: page.locator('[data-ui="avatar"]') })
    .click();
  await page.getByRole('menuitem', { name: /settings/i }).click();
  // Settings groups its sections: Claude Code accounts is under AI accounts & models.
  await page
    .getByText(/AI accounts & models/i)
    .first()
    .click()
    .catch(() => undefined);
  await page
    .getByText(/Claude Code accounts/i)
    .first()
    .click();
  await page
    .getByRole('button', { name: /^Sign in/ })
    .first()
    .click();
  const dialog = page.getByRole('dialog', { name: /Sign .* in/ });
  await dialog.getByRole('button', { name: /Start Claude Code/ }).click();
  const terminal = dialog.locator('[data-ui="terminal"]');
  await dialog.getByRole('button', { name: /Send the code/ }).waitFor({ timeout: 20_000 });
  const folded = (await terminal.count()) === 0;
  await dialog.getByRole('button', { name: /Show the terminal/ }).click();
  await terminal.locator('.xterm-rows').getByText('Paste code here').waitFor({ timeout: 20_000 });
  check('1. the terminal is folded away until "Show the terminal"', folded);
  // A person clicks into it, so each check below proves its own path.
  await terminal.locator('.xterm-screen').click();

  /** What one step sent the engine (each check stands on its own, whatever the one before found). */
  const step = async (act: () => Promise<void>): Promise<string> => {
    const before = sent.length;
    await act();
    await page.waitForTimeout(400);
    return sent.slice(before).join('');
  };
  const typed = await step(() => page.keyboard.type('abc', { delay: 30 }));
  check('2. typed keys reach the program', typed === 'abc', JSON.stringify(typed));

  const setClipboard = (text: string): Promise<unknown> =>
    page.evaluate(`navigator.clipboard.writeText(${JSON.stringify(text)})`);
  await setClipboard('CODE1');
  const ctrlV = await step(() => page.keyboard.press('Control+V'));
  check('3. Ctrl+V pastes the clipboard, never ^V', ctrlV === 'CODE1', JSON.stringify(ctrlV));

  await setClipboard('CODE2');
  const others = await step(async () => {
    await page.keyboard.press('Control+Shift+V');
    await page.keyboard.press('Shift+Insert');
  });
  check('4. Ctrl+Shift+V and Shift+Insert paste', others === 'CODE2CODE2', JSON.stringify(others));

  const keyless = await step(() => page.keyboard.insertText('IME'));
  check('5. text inserted with no key reaches the program', keyless === 'IME', JSON.stringify(keyless));

  await page.keyboard.press('Enter');
  const got = terminal.locator('.xterm-rows').getByText(/GOT-CODE\[/);
  await got.waitFor({ timeout: 10_000 }).catch(() => undefined);
  const shown = (await terminal.locator('.xterm-rows').innerText()).replaceAll('\u00a0', ' ');
  check(
    '6. the program read exactly what was typed and pasted',
    shown.includes('GOT-CODE[abcCODE1CODE2CODE2IME]'),
    shown.split('\n').find((line) => line.includes('GOT-CODE')) ?? 'no GOT-CODE line',
  );
} finally {
  await browser.close();
  engine.kill('SIGTERM');
  await new Promise((resolve) => engine.once('exit', resolve));
  if (values.scratch === undefined) rmSync(scratch, { recursive: true, force: true });
}

const failed = results.filter((result) => !result.ok).length;
process.stdout.write(
  `verify-claude-sign-in-terminal: ${String(results.length - failed)}/${String(results.length)} passed\n`,
);
process.exit(failed === 0 ? 0 : 1);
