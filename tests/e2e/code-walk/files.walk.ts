/**
 * The file tree's additions, walked against the REAL server (./playwright.config.ts): the person makes a new file
 * and a new folder from the tree, uploads a text file and a binary one through the Upload dialog, drops a file on a
 * folder, settles a taken name with Keep both, and sees it all as working-tree changes (git status). Desktop and
 * phone, light and dark, each step's screenshot kept under test-results/code-walk/files/.
 *
 *   pnpm exec playwright test -c tests/e2e/code-walk/playwright.config.ts tests/e2e/code-walk/files.walk.ts
 */
import { readFileSync } from 'node:fs';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { paths } from '../../../src/app/route-paths.ts';
import { en } from '../../../src/copy/en/index.ts';
import { markServedByEngine, startWalkGateway, type WalkGateway } from './gateway.ts';
import { WALK_STATE } from './playwright.config.ts';

interface WalkState {
  readonly url: string;
  readonly token: string;
  readonly project: { readonly id: string; readonly name: string };
}

const SHOTS = new URL('../../../test-results/code-walk/files/', import.meta.url).pathname;
const state = (): WalkState => JSON.parse(readFileSync(WALK_STATE, 'utf8')) as WalkState;
const copy = en.code;
const ui = en.ui.code.tree.file;
const fill = (template: string, values: Readonly<Record<string, string>>): string =>
  template.replace(/\{(\w+)\}/g, (match, name: string) => values[name] ?? match);
/** A PNG's signature and some bytes no text decoder keeps: a binary file. */
const BINARY = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0xff, 0xfe, 0, 7, 0x80]);
const NOTES = 'Notes on the project\n- the first thing\n- the second thing\n';

// The page reaches the engine through a gateway like the LAN page's (./gateway.ts): the dev server has no token.
let gateway: WalkGateway | null = null;
test.beforeAll(async () => {
  const walk = state();
  gateway = await startWalkGateway({
    port: Number(process.env['CODE_WALK_GATEWAY_PORT'] ?? '47615'),
    web: `http://127.0.0.1:${process.env['CODE_WALK_WEB_PORT'] ?? '47614'}`,
    engine: walk.url,
    token: walk.token,
  });
});
test.afterAll(async () => {
  await gateway?.close();
  gateway = null;
});

async function open(page: Page): Promise<WalkState> {
  const walk = state();
  if (gateway === null) throw new Error('no walk gateway');
  await markServedByEngine(page);
  // eslint-disable-next-line restrict/e2e-navigation -- no scenario fixture here: the walk runs on the real server, not the mock (the next expectation waits for the app)
  await page.goto(`${gateway.url}${paths.home()}`);
  const accept = page.getByRole('button', { name: en.ui.acceptTerms.accept });
  if (
    await accept
      .waitFor({ timeout: 15_000 })
      .then(() => true)
      .catch(() => false)
  )
    await accept.click();
  const nav = page.getByRole('navigation', { name: 'Primary' });
  await expect(nav).toBeVisible();
  await nav.getByRole('link', { name: en.shell.routes.code }).click();
  await page.getByRole('button', { name: fill(copy.projects.open, { name: walk.project.name }) }).click();
  await expect(page.locator('h1')).toHaveText(walk.project.name);
  return walk;
}

/** Both themes of the current view, named for the step. */
async function shoot(page: Page, project: string, step: string): Promise<void> {
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await page.waitForTimeout(150);
    await page.screenshot({ path: `${SHOTS}${project}-${scheme}-${step}.png` });
  }
  await page.emulateMedia({ colorScheme: 'light' });
}

/** Drops files on `target` as a drag from the desktop would (the browser's own DataTransfer). */
async function dropOn(page: Page, target: Locator, files: readonly { name: string; text: string }[]): Promise<void> {
  const data = await page.evaluateHandle((list) => {
    const transfer = new DataTransfer();
    for (const file of list) transfer.items.add(new File([file.text], file.name, { type: 'text/plain' }));
    return transfer;
  }, files);
  await target.dispatchEvent('dragover', { dataTransfer: data });
  await target.dispatchEvent('drop', { dataTransfer: data });
}

async function changed(page: Page, walk: WalkState): Promise<readonly string[]> {
  const status = await page.request.get(`${walk.url}/v1/code/projects/${walk.project.id}/git/status`, {
    headers: { authorization: `Bearer ${walk.token}` },
  });
  expect(status.status()).toBe(200);
  return ((await status.json()) as { files: { path: string }[] }).files.map((file) => file.path);
}

const tree = (page: Page) => page.getByRole('tree', { name: copy.explorer.label });

test('desktop: new file and folder, upload text and binary, a drop, Keep both — all in git status', async ({
  page,
}) => {
  const walk = await open(page);
  test.skip((await page.locator('html').getAttribute('data-layout')) === 'compact', 'the IDE is the wide layout');
  await expect(tree(page)).toBeVisible();
  await shoot(page, 'desktop', '1-tree');

  // New file, nested: named in place, then open in the editor.
  await page.getByRole('button', { name: copy.explorer.newFile.action }).click();
  const field = page.getByRole('textbox', { name: fill(ui.newFileLabel, { folder: ui.root }) });
  await field.fill('README.md');
  await field.press('Enter');
  await expect(page.getByText(copy.explorer.name.taken)).toBeVisible();
  await shoot(page, 'desktop', '2-new-file-taken');
  await field.fill('docs/project-notes.md');
  await field.press('Enter');
  await expect(
    page.getByRole('textbox', { name: fill(copy.editor.label, { path: 'docs/project-notes.md' }) }),
  ).toBeVisible();

  // New folder from a folder's menu.
  await tree(page).getByRole('treeitem', { name: /^src/ }).click({ button: 'right' });
  await expect(page.getByRole('menuitem', { name: copy.explorer.menu.newFolder })).toBeVisible();
  await shoot(page, 'desktop', '3-folder-menu');
  await page.getByRole('menuitem', { name: copy.explorer.menu.newFolder }).click();
  const folderField = page.getByRole('textbox', { name: fill(ui.newFolderLabel, { folder: 'src' }) });
  await folderField.fill('assets');
  await folderField.press('Enter');
  await expect(tree(page).getByRole('treeitem', { name: /^assets/ })).toBeVisible();

  // Upload: a text file and a binary one, through the dialog.
  await page.getByRole('button', { name: copy.explorer.upload.action }).click();
  const dialog = page.getByRole('dialog', { name: fill(copy.explorer.upload.title, { folder: copy.explorer.root }) });
  await expect(dialog).toContainText('100 MB');
  await shoot(page, 'desktop', '4-upload-dialog');
  await dialog.locator('input[type="file"]').setInputFiles([
    { name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from(NOTES) },
    { name: 'logo.png', mimeType: 'image/png', buffer: BINARY },
  ]);
  await expect(
    page.getByText(fill(copy.explorer.upload.done.other, { count: '2', folder: copy.explorer.root })),
  ).toBeVisible();

  // A drop on a folder row goes into that folder; a taken name is asked about.
  await dropOn(page, tree(page).getByRole('treeitem', { name: /^src/ }), [{ name: 'todo.txt', text: 'todo\n' }]);
  await expect(page.getByRole('textbox', { name: fill(copy.editor.label, { path: 'src/todo.txt' }) })).toBeVisible();
  await dropOn(page, tree(page).getByRole('treeitem', { name: /^notes\.txt/ }), [
    { name: 'notes.txt', text: 'a second version\n' },
  ]);
  const conflict = page.getByRole('dialog', { name: copy.explorer.conflict.titleOne });
  await expect(conflict).toContainText('notes.txt');
  await shoot(page, 'desktop', '5-conflict');
  await conflict.getByRole('button', { name: copy.explorer.conflict.keepBoth }).click();
  await expect(tree(page).getByRole('treeitem', { name: /^notes \(2\)\.txt/ })).toBeVisible();
  await shoot(page, 'desktop', '6-after');

  // The server's folder: every addition is a working-tree change, the bytes as sent.
  expect(await changed(page, walk)).toEqual(
    expect.arrayContaining(['docs/project-notes.md', 'notes.txt', 'logo.png', 'src/todo.txt', 'notes (2).txt']),
  );
  const auth = { authorization: `Bearer ${walk.token}` };
  const logo = await page.request.get(`${walk.url}/v1/code/projects/${walk.project.id}/file?path=logo.png`, {
    headers: auth,
  });
  expect(await logo.json()).toMatchObject({ binary: true, size: BINARY.length });
  const notes = await page.request.get(`${walk.url}/v1/code/projects/${walk.project.id}/file?path=notes.txt`, {
    headers: auth,
  });
  expect(((await notes.json()) as { content: string }).content).toBe(NOTES);

  // And the Changes view lists them.
  await page
    .getByRole('tablist', { name: copy.sidebar.label })
    .getByRole('tab', { name: copy.sidebar.changes })
    .click();
  await expect(page.getByRole('list', { name: copy.changes.list })).toContainText('notes (2).txt');
  await shoot(page, 'desktop', '7-changes');
});

test('phone: new file and an upload from the Files view', async ({ page }) => {
  const walk = await open(page);
  test.skip((await page.locator('html').getAttribute('data-layout')) !== 'compact', 'the phone view is compact');
  const phone = en.ui.chat.phone;
  await page.getByRole('tablist', { name: phone.views }).getByRole('tab', { name: phone.files }).click();
  await expect(tree(page)).toBeVisible();
  await shoot(page, 'phone', '1-files');

  await page.getByRole('button', { name: copy.explorer.newFile.action }).click();
  const field = page.getByRole('textbox', { name: fill(ui.newFileLabel, { folder: ui.root }) });
  await field.fill('phone-notes.md');
  await shoot(page, 'phone', '2-new-file');
  await field.press('Enter');
  await expect(page.getByRole('textbox', { name: fill(copy.editor.label, { path: 'phone-notes.md' }) })).toBeVisible();
  await page.getByRole('button', { name: copy.compact.backToFiles }).click();

  await page.getByRole('button', { name: copy.explorer.upload.action }).click();
  const dialog = page.getByRole('dialog', { name: fill(copy.explorer.upload.title, { folder: copy.explorer.root }) });
  await shoot(page, 'phone', '3-upload-dialog');
  await dialog
    .locator('input[type="file"]')
    .setInputFiles([{ name: 'from-phone.txt', mimeType: 'text/plain', buffer: Buffer.from(NOTES) }]);
  await expect(page.getByRole('textbox', { name: fill(copy.editor.label, { path: 'from-phone.txt' }) })).toBeVisible();
  await page.getByRole('button', { name: copy.compact.backToFiles }).click();
  await expect(tree(page).getByRole('treeitem', { name: /^from-phone\.txt/ })).toBeVisible();
  await shoot(page, 'phone', '4-after');
  expect(await changed(page, walk)).toEqual(expect.arrayContaining(['phone-notes.md', 'from-phone.txt']));
});
