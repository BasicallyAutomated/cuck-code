/**
 * The desktop app's right-click and file drops on Linux, with real X11 input (XTest, and a GTK 3 window dragging files
 * as a file manager does: tests/native/real-drop.ts) — the owner's report of 2026-11-25.
 *  - Right-click: a file-tree row opens the tree's own menu with its items (a folder's and a file's); off every row,
 *    nothing opens; a text field gets Cut / Copy / Paste / Select all, which work. WebKitGTK's own menu (a native
 *    GTK window, counted with `nativePopupCount`) never opens anywhere.
 *  - Drops: a file dragged from outside the app onto the Upload dialog's drop area, and onto a folder row of the tree,
 *    is uploaded byte for byte (its text shows in the editor). WebKitGTK shows a page such a drag only as a withheld
 *    `text/uri-list` (no Files: measured here), so the window takes the drop (src-tauri/src/file_drop.rs) and the page
 *    turns it back into an HTML drop (src/platform/tauri/file-drop.ts); this is that path, end to end. In the Flatpak (NATIVE_SANDBOX=flatpak, the EL9 gate) the
 *    file lives in the home folder, read through the sandbox's read-only host filesystem; the negative control drops one
 *    from /tmp, which the sandbox cannot see, and its bytes never arrive.
 * Linux only (X11): elsewhere the suite skips with the reason.
 */
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { $, $$, browser, expect } from '@wdio/globals';
import { en } from '../../../src/copy/en/index.ts';
import { CODE_PROJECT_PARAM } from '../../../src/features/code/params.ts';
import { SAMPLE_PROJECT_ID } from '../../../src/mocks/code.mock.ts';
import { buttonNamed, clickLikePointer, openRoute } from '../app.ts';
import { realClick } from '../real-input.ts';
import { dismissPopups, nativePopupCount, realDropFiles, realDropUnavailable, realRightClick } from '../real-drop.ts';

const TIMEOUT = 15_000;
const TREE = `[role="tree"][aria-label="${en.code.explorer.label}"]`;
const MENU = '[data-ui="context-menu"]';
const sandboxed = process.env['NATIVE_SANDBOX'] === 'flatpak';
const run = String(process.pid);
const fixtures = path.join(os.homedir(), `native-drop-${run}`);
const outside = path.join(os.tmpdir(), `native-drop-${run}`);

const fill = (text: string, values: Readonly<Record<string, string>>): string =>
  text.replace(/\{(\w+)\}/g, (_match, key: string) => values[key] ?? `{${key}}`);

async function openProject(): Promise<void> {
  await openRoute('code', undefined, { [CODE_PROJECT_PARAM]: SAMPLE_PROJECT_ID });
  await $(TREE).waitForDisplayed({ timeout: 30_000 });
}

/** The tree row whose visible name starts with `name` (rows carry badges after it). */
async function treeRow(name: string): Promise<WebdriverIO.Element> {
  let found: WebdriverIO.Element | undefined;
  await browser.waitUntil(
    async () => {
      for (const row of await $$(`${TREE} [role="treeitem"]`).getElements()) {
        if ((await row.getText()).trim().startsWith(name)) {
          found = row;
          return true;
        }
      }
      return false;
    },
    { timeout: TIMEOUT, timeoutMsg: `no tree row "${name}"` },
  );
  if (found === undefined) throw new Error(`no tree row "${name}"`);
  return found;
}

/** The open context menu's items, each with whether it is drawn (a size, not transparent): never an empty strip. */
async function openMenu(): Promise<readonly { readonly label: string; readonly drawn: boolean }[]> {
  await $(MENU).waitForDisplayed({ timeout: TIMEOUT });
  // Past the open animation.
  await browser.pause(400);
  return browser.execute((selector: string) => {
    const menu = document.querySelector(selector);
    return [...(menu?.querySelectorAll('[role="menuitem"]') ?? [])].map((item) => {
      const box = item.getBoundingClientRect();
      const style = getComputedStyle(item);
      const label = item.querySelector('[class*="item-label"]')?.textContent ?? item.textContent;
      return {
        label: label.trim(),
        drawn: box.width > 20 && box.height > 10 && style.visibility !== 'hidden' && Number(style.opacity) > 0.5,
      };
    });
  }, MENU);
}

async function closeMenu(): Promise<void> {
  dismissPopups();
  await $(MENU).waitForDisplayed({ reverse: true, timeout: TIMEOUT });
}

async function noMenuOpens(): Promise<void> {
  await browser.pause(700);
  expect(await $(MENU).isExisting()).toBe(false);
  expect(await nativePopupCount()).toBe(0);
}

/** The editor's text once `name` is open in it (the single uploaded file opens there). */
async function editorShows(marker: string, timeout = TIMEOUT): Promise<boolean> {
  return browser
    .waitUntil(
      () =>
        browser.execute(
          (text: string) => document.querySelector('.cm-content')?.textContent.includes(text) === true,
          marker,
        ),
      { timeout, timeoutMsg: `the editor never showed "${marker}"` },
    )
    .then(
      () => true,
      () => false,
    );
}

/** Records what the page saw of the drag (dragenter … drop), to say why a drop did not arrive. */
async function recordDrag(): Promise<void> {
  await browser.execute(() => {
    const seen: string[] = [];
    window.addEventListener('unhandledrejection', (event) => {
      seen.push(`unhandledrejection ${String(event.reason)}`);
    });
    Reflect.set(window, '__nativeDragSeen', seen);
    for (const type of ['dragenter', 'dragover', 'dragleave', 'drop']) {
      document.addEventListener(
        type,
        (event) => {
          const drag = event as DragEvent;
          const files = [...(drag.dataTransfer?.files ?? [])].map((file) => `${file.name}:${String(file.size)}`);
          const last = seen.at(-1);
          const entry = type === 'drop' ? (drag.dataTransfer?.items[0]?.webkitGetAsEntry() ?? null) : undefined;
          const line = `${type} types=${[...(drag.dataTransfer?.types ?? [])].join('|')} files=${files.join('|')}${
            entry === undefined
              ? ''
              : ` entry=${entry === null ? 'null' : `${entry.isFile ? 'file' : 'dir'}:${entry.fullPath}`}`
          }`;
          if (last !== line) seen.push(line);
        },
        { capture: true },
      );
    }
  });
}

/** What the page saw of the drag, and what the Files view shows now (uploads, toasts). */
async function dragReport(): Promise<string> {
  return browser.execute(() => {
    const seen = (Reflect.get(window, '__nativeDragSeen') as string[] | undefined) ?? [];
    const toasts = [...document.querySelectorAll('[data-ui="toast"], [role="status"], [role="alert"]')]
      .map((node) => node.textContent.trim())
      .filter((text) => text !== '');
    return JSON.stringify({ seen, toasts, editor: document.querySelector('.cm-content')?.textContent.slice(0, 80) });
  });
}

function fixture(dir: string, name: string): { readonly file: string; readonly marker: string } {
  const marker = `dropped through ${name} ${run} ${String(Date.now())}`;
  mkdirSync(dir, { recursive: true });
  const file = path.join(dir, name);
  writeFileSync(file, `${marker}\n`);
  return { file, marker };
}

describe('desktop input: right-click menus and file drops (Linux, real X11 input)', () => {
  before(function () {
    const why = realDropUnavailable();
    if (why !== null) {
      this.skip();
    }
  });
  after(() => {
    rmSync(fixtures, { recursive: true, force: true });
    rmSync(outside, { recursive: true, force: true });
  });

  it('a folder row’s right-click opens the tree’s menu with its items drawn, and no native menu', async () => {
    await openProject();
    expect(await nativePopupCount()).toBe(0);
    await realRightClick(await treeRow('src'));
    const items = await openMenu();
    expect(items.map((item) => item.label)).toEqual([
      en.code.explorer.menu.newFile,
      en.code.explorer.menu.newFolder,
      en.code.explorer.menu.upload,
    ]);
    expect(items.every((item) => item.drawn)).toBe(true);
    expect(await nativePopupCount()).toBe(0);
    await closeMenu();
  });

  it('a file row’s menu starts with Open (it was an empty strip)', async () => {
    await openProject();
    await realRightClick(await treeRow('README'));
    const items = await openMenu();
    expect(items[0]?.label).toBe(en.code.explorer.menu.open);
    expect(items.length).toBeGreaterThan(1);
    expect(items.every((item) => item.drawn)).toBe(true);
    expect(await nativePopupCount()).toBe(0);
    await closeMenu();
  });

  it('off every row, and off text, nothing opens: neither an empty menu nor WebKitGTK’s', async () => {
    await openProject();
    const area = await $('[data-ui="file-tree"]').getElement();
    const height = (await area.getSize()).height;
    await realRightClick(area, { x: 20, y: Math.max(5, height - 6) });
    await noMenuOpens();
    await realRightClick(await $('main').getElement(), { x: 400, y: 10 });
    await noMenuOpens();
  });

  it('a text field’s right-click: Cut, Copy, Paste, Select all — and they edit the field', async () => {
    await openRoute('chat');
    const field = await $('textarea').getElement();
    await field.waitForDisplayed({ timeout: 30_000 });
    const text = `alpha beta ${run}`;
    await browser.execute(
      (element: HTMLElement, value: string) => {
        const area = element as HTMLTextAreaElement;
        area.focus();
        // A draft kept from an earlier run is replaced.
        area.select();
        // eslint-disable-next-line @typescript-eslint/no-deprecated -- types as a person does (React sees the input)
        document.execCommand('insertText', false, value);
        area.setSelectionRange(0, area.value.length);
      },
      field,
      text,
    );
    const value = () => browser.execute((element: HTMLElement) => (element as HTMLTextAreaElement).value, field);
    expect(await value()).toBe(text);

    await realRightClick(field, { x: 12, y: 12 });
    const items = await openMenu();
    expect(items.map((item) => item.label)).toEqual([
      en.shell.textMenu.cut,
      en.shell.textMenu.copy,
      en.shell.textMenu.paste,
      en.shell.textMenu.selectAll,
    ]);
    expect(items.every((item) => item.drawn)).toBe(true);
    expect(await nativePopupCount()).toBe(0);
    await realClick(await buttonInMenu(en.shell.textMenu.cut));
    await browser.waitUntil(async () => (await value()) === '', { timeout: TIMEOUT, timeoutMsg: 'Cut left the text' });
    expect(await browser.execute(() => navigator.clipboard.readText())).toBe(text);

    await realRightClick(field, { x: 12, y: 12 });
    await openMenu();
    await realClick(await buttonInMenu(en.shell.textMenu.paste));
    await browser.waitUntil(async () => (await value()) === text, {
      timeout: TIMEOUT,
      timeoutMsg: 'Paste put nothing back',
    });

    await browser.execute((element: HTMLElement) => {
      (element as HTMLTextAreaElement).setSelectionRange(0, 0);
    }, field);
    await realRightClick(field, { x: 12, y: 12 });
    await openMenu();
    await realClick(await buttonInMenu(en.shell.textMenu.selectAll));
    await browser.waitUntil(
      () =>
        browser.execute((element: HTMLElement) => {
          const area = element as HTMLTextAreaElement;
          return area.selectionStart === 0 && area.selectionEnd === area.value.length;
        }, field),
      { timeout: TIMEOUT, timeoutMsg: 'Select all did not select the field’s text' },
    );
  });

  it('a file dropped from outside the app on the Upload dialog’s drop area is uploaded, byte for byte', async () => {
    await openProject();
    await clickLikePointer(await buttonNamed(en.code.explorer.upload.action));
    const title = fill(en.code.explorer.upload.title, { folder: en.code.explorer.root });
    const dialog = await $('[role="dialog"]').getElement();
    await dialog.waitForDisplayed({ timeout: TIMEOUT });
    expect(await dialog.getText()).toContain(title);
    const zone = await $('[data-ui="file-dropzone"] [role="group"]').getElement();
    const { file, marker } = fixture(fixtures, `dialog-${run}.txt`);
    await recordDrag();
    await realDropFiles([file], zone);
    const arrived = await editorShows(marker);
    if (!arrived) throw new Error(`the drop never arrived: ${await dragReport()}`);
    await treeRow(path.basename(file));
  });

  it('a file dropped on a folder row goes into that folder, byte for byte', async () => {
    await openProject();
    const { file, marker } = fixture(fixtures, `row-${run}.txt`);
    await recordDrag();
    await realDropFiles([file], await treeRow('src'));
    const arrived = await editorShows(marker);
    if (!arrived) throw new Error(`the drop never arrived: ${await dragReport()}`);
  });

  it('negative control (Flatpak): a file the sandbox cannot see (/tmp) never arrives', async function () {
    if (!sandboxed) this.skip();
    await openProject();
    await clickLikePointer(await buttonNamed(en.code.explorer.upload.action));
    const zone = await $('[data-ui="file-dropzone"] [role="group"]').getElement();
    await zone.waitForDisplayed({ timeout: TIMEOUT });
    const { file, marker } = fixture(outside, `hidden-${run}.txt`);
    await recordDrag();
    await realDropFiles([file], zone);
    expect(await editorShows(marker, 6_000)).toBe(false);
    // Why: the page was handed the file by name, and its bytes could not be read.
    process.stdout.write(`negative control: ${await dragReport()}\n`);
  });
});

/** The open menu's item named `label` (its label, before any shortcut). */
async function buttonInMenu(label: string): Promise<WebdriverIO.Element> {
  for (const item of await $$(`${MENU} [role="menuitem"]`).getElements()) {
    if ((await item.getText()).trim().startsWith(label)) return item;
  }
  throw new Error(`no menu item "${label}"`);
}
