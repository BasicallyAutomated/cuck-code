/**
 * The desktop app's right-click (src/app/shell/route-effects.ts › useNativeContextMenuPolicy, NativeTextMenu.tsx,
 * text-menu.ts): on Linux the webview's own menu never shows (WebKitGTK's is an empty strip in a release build) and the
 * app's text menu gives text fields, editors and selected text Cut / Copy / Paste / Select all; the app's own menus
 * (a ContextMenu area) still open alone; anywhere else nothing opens. Browsers keep their menu; Windows and macOS keep
 * theirs on text.
 */
import { cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ContextMenu, type MenuItemSpec } from '@cuckcode/ui';
import { t } from '../../../src/copy/index.ts';
import { NativeTextMenu } from '../../../src/app/shell/NativeTextMenu.tsx';
import { useNativeContextMenuPolicy } from '../../../src/app/shell/route-effects.ts';
import { textMenuItems, textMenuTargetOf, type TextMenuActions } from '../../../src/app/shell/text-menu.ts';
import type { Platform } from '../../../src/platform/types.ts';
import { createFakePlatform, createTestServices, TestProviders } from './harness.tsx';

beforeEach(() => {
  // A release build: `tauri dev` (import.meta.env.DEV) keeps the webview's menu for Inspect.
  vi.stubEnv('DEV', false);
});
afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

/** Whether a trusted-looking right-click on `element` would still show the webview's own menu. */
function nativeMenuShows(element: Element): boolean {
  return fireEvent.contextMenu(element, { clientX: 4, clientY: 4, button: 2 });
}

describe('the native context menu policy', () => {
  const field = (): HTMLTextAreaElement => {
    const area = document.createElement('textarea');
    document.body.append(area);
    return area;
  };
  const plain = (): HTMLDivElement => {
    const div = document.createElement('div');
    div.textContent = 'plain';
    document.body.append(div);
    return div;
  };

  it('Linux desktop: never the webview’s menu, on text or off it, even when a handler stops the event', () => {
    renderHook(() => {
      useNativeContextMenuPolicy('tauri', 'linux');
    });
    const area = field();
    const div = plain();
    div.addEventListener('contextmenu', (event) => {
      event.stopPropagation();
    });
    expect(nativeMenuShows(area)).toBe(false);
    expect(nativeMenuShows(div)).toBe(false);
  });

  it('Windows and macOS desktop: kept on text, off elsewhere', () => {
    for (const os of ['windows', 'macos'] as const) {
      const { unmount } = renderHook(() => {
        useNativeContextMenuPolicy('tauri', os);
      });
      expect(nativeMenuShows(field())).toBe(true);
      expect(nativeMenuShows(plain())).toBe(false);
      unmount();
    }
  });

  it('the web, and `tauri dev`: the browser’s menu everywhere', () => {
    const { unmount } = renderHook(() => {
      useNativeContextMenuPolicy('web', 'linux');
    });
    expect(nativeMenuShows(plain())).toBe(true);
    unmount();
    vi.stubEnv('DEV', true);
    renderHook(() => {
      useNativeContextMenuPolicy('tauri', 'linux');
    });
    expect(nativeMenuShows(plain())).toBe(true);
  });
});

describe('the text menu’s items', () => {
  const actions = (overrides: Partial<TextMenuActions> = {}): TextMenuActions => ({
    copyText: vi.fn(() => Promise.resolve(true)),
    readClipboardText: vi.fn(() => Promise.resolve('pasted')),
    t,
    ...overrides,
  });
  const labels = (items: readonly MenuItemSpec[]) =>
    items.map((item) => ('separator' in item ? '—' : `${item.label}${item.disabled === true ? ' (off)' : ''}`));

  it('a field with a selection: Cut, Copy, Paste, Select all; Copy and Cut copy the selected text', () => {
    const input = document.createElement('input');
    input.value = 'hello world';
    document.body.append(input);
    input.setSelectionRange(0, 5);
    const exec = vi.fn(() => true);
    Object.defineProperty(document, 'execCommand', { value: exec, configurable: true });
    const given = actions();
    const items = textMenuItems(textMenuTargetOf(input, document), given);
    expect(labels(items)).toEqual([
      t('shell.textMenu.cut'),
      t('shell.textMenu.copy'),
      t('shell.textMenu.paste'),
      '—',
      t('shell.textMenu.selectAll'),
    ]);
    const cut = items.find((item) => item.id === 'cut');
    if (cut === undefined || 'separator' in cut) throw new Error('no Cut');
    cut.onSelect();
    expect(given.copyText).toHaveBeenCalledWith('hello');
    expect(exec).toHaveBeenCalledWith('delete', false, undefined);
    expect(document.activeElement).toBe(input);
  });

  it('Paste puts focus and the selection back, then inserts the clipboard’s text as typing does', async () => {
    const area = document.createElement('textarea');
    area.value = 'abc';
    document.body.append(area);
    area.setSelectionRange(1, 2);
    const exec = vi.fn(() => true);
    Object.defineProperty(document, 'execCommand', { value: exec, configurable: true });
    const items = textMenuItems(textMenuTargetOf(area, document), actions());
    area.blur();
    area.setSelectionRange(3, 3);
    const paste = items.find((item) => item.id === 'paste');
    if (paste === undefined || 'separator' in paste) throw new Error('no Paste');
    paste.onSelect();
    await waitFor(() => {
      expect(exec).toHaveBeenCalledWith('insertText', false, 'pasted');
    });
    expect(document.activeElement).toBe(area);
    expect([area.selectionStart, area.selectionEnd]).toEqual([1, 2]);
  });

  it('read-only, password and empty fields turn the items that make no sense there off', () => {
    const readOnly = document.createElement('input');
    readOnly.value = 'kept';
    readOnly.readOnly = true;
    const secret = document.createElement('input');
    secret.type = 'password';
    secret.value = 'hunter22';
    const empty = document.createElement('textarea');
    document.body.append(readOnly, secret, empty);
    readOnly.setSelectionRange(0, 4);
    secret.setSelectionRange(0, 8);
    const off = (element: Element) =>
      textMenuItems(textMenuTargetOf(element, document), actions())
        .filter((item) => !('separator' in item) && item.disabled === true)
        .map((item) => item.id);
    expect(off(readOnly)).toEqual(['cut', 'paste']);
    expect(off(secret)).toEqual(['cut', 'copy']);
    expect(off(empty)).toEqual(['cut', 'copy', 'selectAll']);
  });

  it('no Paste where the platform cannot read the clipboard', () => {
    const area = document.createElement('textarea');
    document.body.append(area);
    const paste = textMenuItems(textMenuTargetOf(area, document), actions({ readClipboardText: undefined })).find(
      (item) => item.id === 'paste',
    );
    expect(paste !== undefined && !('separator' in paste) && paste.disabled).toBe(true);
  });

  it('selected text outside a field: Copy only; nothing selected and no field: no items', () => {
    const paragraph = document.createElement('p');
    paragraph.textContent = 'a transcript line';
    document.body.append(paragraph);
    expect(textMenuItems(textMenuTargetOf(paragraph, document), actions())).toEqual([]);
    const range = document.createRange();
    range.selectNodeContents(paragraph);
    document.getSelection()?.removeAllRanges();
    document.getSelection()?.addRange(range);
    const given = actions();
    const items = textMenuItems(textMenuTargetOf(paragraph, document), given);
    expect(labels(items)).toEqual([t('shell.textMenu.copy')]);
    const [copy] = items;
    if (copy === undefined || 'separator' in copy) throw new Error('no Copy');
    copy.onSelect();
    expect(given.copyText).toHaveBeenCalledWith('a transcript line');
  });

  it('an editor (contenteditable) is a field: Cut, Copy, Paste, Select all', () => {
    const editor = document.createElement('div');
    editor.setAttribute('contenteditable', 'true');
    editor.textContent = 'code';
    document.body.append(editor);
    expect(textMenuTargetOf(editor, document)?.kind).toBe('editor');
    expect(textMenuItems(textMenuTargetOf(editor, document), actions())).toHaveLength(5);
  });
});

describe('NativeTextMenu', () => {
  function renderMenu(platform: Partial<Platform>) {
    const services = createTestServices({ platform: createFakePlatform({ kind: 'tauri', os: 'linux', ...platform }) });
    const rowItems: MenuItemSpec[] = [{ id: 'open', label: t('code.explorer.menu.open'), onSelect: vi.fn() }];
    render(
      <TestProviders services={services}>
        <NativeTextMenu>
          <textarea aria-label="notes" defaultValue="some notes" />
          <p>{t('shell.textMenu.label')}</p>
          <ContextMenu label={t('code.explorer.label')} items={rowItems}>
            <span data-testid="row">README.md</span>
          </ContextMenu>
        </NativeTextMenu>
      </TestProviders>,
    );
    return services;
  }

  it('Linux desktop: a field’s right-click opens Cut / Copy / Paste / Select all', async () => {
    renderMenu({ readClipboardText: () => Promise.resolve('x') });
    fireEvent.contextMenu(screen.getByRole('textbox', { name: 'notes' }), { clientX: 5, clientY: 5 });
    const menu = await screen.findByRole('menu', { name: t('shell.textMenu.label') });
    const names = [...menu.querySelectorAll('[role="menuitem"]')].map((item) => item.textContent);
    const words = ['cut', 'copy', 'paste', 'selectAll'] as const;
    expect(names).toHaveLength(words.length);
    words.forEach((word, index) => {
      expect(names[index]?.startsWith(t(`shell.textMenu.${word}`))).toBe(true);
    });
  });

  it('Select all from the menu selects the field’s whole text and keeps focus there', async () => {
    const user = userEvent.setup();
    renderMenu({});
    const field = screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'notes' });
    // A right button press focuses the field before the contextmenu event, as in the webview.
    field.focus();
    fireEvent.contextMenu(field, { clientX: 5, clientY: 5 });
    await user.click(await screen.findByRole('menuitem', { name: new RegExp(`^${t('shell.textMenu.selectAll')}`) }));
    await waitFor(() => {
      expect(document.activeElement).toBe(field);
    });
    expect([field.selectionStart, field.selectionEnd]).toEqual([0, field.value.length]);
  });

  it('off text: no menu at all; on an app menu’s area: that menu alone', async () => {
    renderMenu({});
    fireEvent.contextMenu(screen.getByText(t('shell.textMenu.label')), { clientX: 5, clientY: 5 });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.queryByRole('menu')).toBeNull();
    fireEvent.contextMenu(screen.getByTestId('row'), { clientX: 5, clientY: 5 });
    expect(await screen.findByRole('menu', { name: t('code.explorer.label') })).toBeInTheDocument();
    expect(screen.queryByRole('menu', { name: t('shell.textMenu.label') })).toBeNull();
  });

  it('other platforms: no text menu (the webview’s own stays on text)', async () => {
    renderMenu({ os: 'windows' });
    fireEvent.contextMenu(screen.getByRole('textbox', { name: 'notes' }), { clientX: 5, clientY: 5 });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.queryByRole('menu')).toBeNull();
  });
});
