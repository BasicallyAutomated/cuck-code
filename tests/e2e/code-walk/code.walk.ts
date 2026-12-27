/**
 * The browser walk of A1.13 (./playwright.config.ts): a person signs in to the REAL server and works in the sample
 * project, whose commands run in a REAL sandbox.
 *
 *  - desktop: open a file, run the tests (one fails), fix it in the editor and save, search, run them again (they
 *    pass), commit from the Changes view, open a terminal and see the sandbox's `/work` and user;
 *  - phone (the chat-first view, A2.38): the files read-only, and a change made on the server shows in Changes with its
 *    diff, one file at a time.
 */
import { readFileSync } from 'node:fs';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { paths } from '../../../src/app/route-paths.ts';
import { en } from '../../../src/copy/en/index.ts';
import { WALK_STATE } from './playwright.config.ts';

interface WalkState {
  readonly url: string;
  /** The engine's launch token (`Authorization: Bearer <token>`): there is no account to sign in to (L.11). */
  readonly token: string;
  readonly project: { readonly id: string; readonly name: string };
  /** The walk server's process (SIGUSR2 cuts its realtime connections). */
  readonly pid: number;
}

const state = (): WalkState => JSON.parse(readFileSync(WALK_STATE, 'utf8')) as WalkState;
const copy = en.code;
const ui = en.ui.codeWorkspace;
const fill = (template: string, values: Readonly<Record<string, string>>): string =>
  template.replace(/\{(\w+)\}/g, (match, name: string) => values[name] ?? match);

async function signInAndOpen(page: Page): Promise<WalkState> {
  const walk = state();
  // L.11: no sign-in pages; the app opens as its one local person.
  // eslint-disable-next-line restrict/e2e-navigation -- no scenario fixture here: the walk runs on the real server, not the mock (the next expectation waits for the app)
  await page.goto(paths.home());
  // A new account first accepts the current terms (the privacy module's gate).
  const nav = page.getByRole('navigation', { name: 'Primary' });
  const accept = page.getByRole('button', { name: en.ui.acceptTerms.accept });
  const gated = await accept
    .waitFor({ timeout: 15_000 })
    .then(() => true)
    .catch(() => false);
  if (gated) await accept.click();
  await expect(nav).toBeVisible();
  await nav.getByRole('link', { name: en.shell.routes.code }).click();
  await page.getByRole('button', { name: fill(copy.projects.open, { name: walk.project.name }) }).click();
  await expect(page.locator('h1')).toHaveText(walk.project.name);
  return walk;
}

/**
 * Presses a button from the keyboard. The panel header's icon buttons sit under the panel splitter's hit area at
 * this size (it intercepts the pointer: an Intake finding), so the walk uses them as a keyboard user does.
 */
async function press(button: Locator): Promise<void> {
  await button.focus();
  await button.press('Enter');
}

/** The project's files tree: `src` expanded, then a file opened. */
async function openFile(page: Page, folder: string | null, name: string): Promise<void> {
  const tree = page.getByRole('tree', { name: copy.explorer.label });
  if (folder !== null) {
    const item = tree.getByRole('treeitem', { name: folder });
    if ((await item.getAttribute('aria-expanded')) !== 'true') await item.click();
  }
  await tree.getByRole('treeitem', { name }).click();
}

test('desktop: files, tests, search, git and a terminal — in the sandbox', async ({ page }) => {
  await signInAndOpen(page);
  test.skip((await page.locator('html').getAttribute('data-layout')) === 'compact', 'the IDE is the wide layout');

  // Files: the sample's math.ts, with the bug.
  await openFile(page, 'src', 'math.ts');
  const editor = page.getByRole('textbox', { name: fill(copy.editor.label, { path: 'src/math.ts' }) });
  await expect(editor).toContainText('return a - b;');

  // Tests: one fails (the run happens in the sandbox: Node's runner over the sample).
  const panel = page.getByRole('tablist', { name: copy.panel.label });
  // The panel's tabs by keyboard (Terminal → Tests), as a keyboard user moves through them.
  await panel.getByRole('tab', { name: copy.panel.terminal }).focus();
  await page.keyboard.press('ArrowRight');
  await expect(panel.getByRole('tab', { name: new RegExp(copy.panel.tests) })).toHaveAttribute('aria-selected', 'true');
  await press(page.getByRole('button', { name: copy.panel.runTests }).first());
  await expect(page.getByRole('tree', { name: copy.panel.testResults })).toBeVisible({ timeout: 60_000 });
  await expect(panel.getByRole('tab', { name: new RegExp(copy.panel.tests) })).toContainText('1', { timeout: 60_000 });

  // Fix it in the editor and save (the write goes to the project's folder; the sandbox sees it).
  await editor.click();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.insertText(
    [
      '/** Small arithmetic helpers. */',
      'export function add(a: number, b: number): number {',
      '  return a + b;',
      '}',
      '',
      'export function subtract(a: number, b: number): number {',
      '  return a - b;',
      '}',
      '',
      'export function clamp(value: number, min: number, max: number): number {',
      '  return Math.min(max, Math.max(min, value));',
      '}',
      '',
    ].join('\n'),
  );
  await page.keyboard.press('ControlOrMeta+s');
  await expect(page.getByText(fill(copy.editor.saved, { path: 'src/math.ts' }))).toBeVisible();

  // Search finds the fix.
  const sidebar = page.getByRole('tablist', { name: copy.sidebar.label });
  await sidebar.getByRole('tab', { name: copy.sidebar.search }).click();
  await page.getByRole('searchbox', { name: ui.search.label }).fill('return a +');
  await page.getByRole('button', { name: ui.search.submit, exact: true }).click();
  await expect(page.getByRole('tree', { name: copy.search.results })).toContainText('math.ts');

  // The tests pass now.
  await press(page.getByRole('button', { name: copy.panel.runTests }).first());
  await expect(panel.getByRole('tab', { name: new RegExp(copy.panel.tests) })).toHaveText(copy.panel.tests, {
    timeout: 60_000,
  });

  // Git: the change is listed; commit it.
  await sidebar.getByRole('tab', { name: copy.sidebar.changes }).click();
  await expect(page.getByRole('list', { name: copy.changes.list })).toContainText('math.ts');
  await page.getByRole('textbox', { name: ui.commit.label }).fill('Fix add');
  await page.getByRole('button', { name: ui.commit.submit, exact: true }).click();
  await expect(page.getByText(/Committed [0-9a-f]{7,}: Fix add/)).toBeVisible();
  await expect(page.getByText(copy.changes.clean)).toBeVisible();

  // A terminal in the sandbox: its working folder is /work, and it is the sandbox's user.
  await panel.getByRole('tab', { name: new RegExp(copy.panel.tests) }).focus();
  await page.keyboard.press('ArrowLeft');
  await press(page.getByRole('button', { name: copy.panel.newTerminal }).first());
  const terminal = page.getByRole('textbox', { name: /Terminal 1/ });
  await expect(terminal).toBeAttached({ timeout: 30_000 });
  await terminal.focus();
  await page.keyboard.type('echo where=$(pwd) user=$(id -u) net=$(ls /sys/class/net)');
  await page.keyboard.press('Enter');
  await expect(page.locator('.xterm-rows')).toContainText('where=/work', { timeout: 30_000 });
  await expect(page.locator('.xterm-rows')).toContainText('net=lo');

  // A1.12: the connection is cut twice while the shell prints; the terminal resumes where its output left off, so
  // every number shows exactly once and in order (the marker is computed, so the typed command never matches it).
  await page.keyboard.type('clear; for i in $(seq 1 40); do printf "r$i "; sleep 0.05; done; echo; echo end-$((6*7))');
  await page.keyboard.press('Enter');
  await expect(page.locator('.xterm-rows')).toContainText('r3 ', { timeout: 30_000 });
  process.kill(state().pid, 'SIGUSR2');
  await page.waitForTimeout(700);
  process.kill(state().pid, 'SIGUSR2');
  await expect(page.locator('.xterm-rows')).toContainText('end-42', { timeout: 30_000 });
  const shown = ((await page.locator('.xterm-rows').textContent()) ?? '').replace(/\s+/g, ' ');
  const numbers = [...shown.matchAll(/(?<![\w$])r(\d+) /g)].map((match) => Number(match[1]));
  expect(numbers).toEqual(Array.from({ length: 40 }, (_, index) => index + 1));
});

test('phone: the files read-only, and a change on the server in Changes with its diff', async ({ page, request }) => {
  const walk = await signInAndOpen(page);
  test.skip((await page.locator('html').getAttribute('data-layout')) !== 'compact', 'the phone view is compact');
  const phone = en.ui.chat.phone;
  const views = page.getByRole('tablist', { name: phone.views });
  await expect(views.getByRole('tab')).toHaveText([
    phone.chat,
    phone.changes,
    phone.terminal,
    phone.files,
    phone.preview,
    phone.session,
    phone.more,
  ]);

  await views.getByRole('tab', { name: phone.files }).click();
  await openFile(page, null, 'README.md');
  await expect(page.getByRole('textbox', { name: fill(copy.editor.label, { path: 'README.md' }) })).toContainText(
    'tiny-math',
  );
  await page.getByRole('button', { name: copy.compact.backToFiles }).click();

  // Someone changes a file on the server (another device, the agent): the phone's Changes lists it with its diff.
  const auth = { authorization: `Bearer ${walk.token}` };
  const readme = await request.get(`${walk.url}/v1/code/projects/${walk.project.id}/file?path=README.md`, {
    headers: auth,
  });
  const file = (await readme.json()) as { content: string; etag: string };
  const written = await request.put(`${walk.url}/v1/code/projects/${walk.project.id}/file`, {
    headers: auth,
    data: { path: 'README.md', content: `${file.content}\nWritten from the phone walk.\n`, baseEtag: file.etag },
  });
  expect(written.status()).toBe(200);
  await views.getByRole('tab', { name: phone.changes }).click();
  const changes = page.getByRole('list', { name: phone.diff.label });
  await expect(changes).toContainText('README.md');
  await changes.getByText('README.md').click();
  await expect(page.getByText('Written from the phone walk.')).toBeVisible();
});
