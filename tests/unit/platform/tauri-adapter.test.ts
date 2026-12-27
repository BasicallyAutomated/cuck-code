/**
 * Tauri adapter against mocked @tauri-apps modules: each native capability maps to exactly one call, and
 * external URLs leave through window.open (Rust's on_new_window guard decides) only after the allowlist —
 * external anchors (`target="_blank"`) included, which WebKitGTK would otherwise never hand to the shell.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const native = vi.hoisted(() => ({
  setAppTheme: vi.fn<(theme?: 'light' | 'dark' | null) => Promise<void>>(() => Promise.resolve()),
  windowTheme: vi.fn<() => Promise<'light' | 'dark' | null>>(() => Promise.resolve('dark')),
  show: vi.fn(() => Promise.resolve()),
  setFocus: vi.fn(() => Promise.resolve()),
  setZoom: vi.fn<(factor: number) => Promise<void>>(() => Promise.resolve()),
  info: vi.fn<(message: string) => Promise<void>>(() => Promise.resolve()),
  warn: vi.fn<(message: string) => Promise<void>>(() => Promise.resolve()),
  error: vi.fn<(message: string) => Promise<void>>(() => Promise.resolve()),
}));

vi.mock('@tauri-apps/api/app', () => ({ setTheme: native.setAppTheme }));
vi.mock('@tauri-apps/api/window', () => ({
  getCurrentWindow: () => ({ theme: native.windowTheme, show: native.show, setFocus: native.setFocus }),
}));
vi.mock('@tauri-apps/api/webview', () => ({ getCurrentWebview: () => ({ setZoom: native.setZoom }) }));
vi.mock('@tauri-apps/plugin-log', () => ({ info: native.info, warn: native.warn, error: native.error }));

const { createTauriPlatform } = await import('../../../src/platform/tauri/adapter.ts');
const { routeNewWindowLinks } = await import('../../../src/platform/tauri/links.ts');

beforeEach(() => {
  for (const fn of Object.values(native)) fn.mockClear();
});

describe('createTauriPlatform', () => {
  it('is a web platform with native overrides', () => {
    const platform = createTauriPlatform();
    expect(platform.kind).toBe('tauri');
    expect(typeof platform.copyText).toBe('function');
    expect(typeof platform.storage.get).toBe('function');
  });

  it('offers no file saving (the webviews drop download links): the app shows Copy instead', () => {
    expect(createTauriPlatform().saveFile).toBeUndefined();
  });

  it('applies theme preferences app-wide (null = follow the OS)', async () => {
    const platform = createTauriPlatform();
    await platform.applyThemePreference('dark');
    await platform.applyThemePreference('system');
    expect(native.setAppTheme.mock.calls).toEqual([['dark'], [null]]);
  });

  it('reads the native window theme', async () => {
    await expect(createTauriPlatform().readNativeTheme?.()).resolves.toBe('dark');
  });

  it('reveals by showing, then focusing the window', async () => {
    await createTauriPlatform().revealWindow();
    expect(native.show).toHaveBeenCalledTimes(1);
    expect(native.setFocus).toHaveBeenCalledTimes(1);
    expect(native.show.mock.invocationCallOrder[0]).toBeLessThan(native.setFocus.mock.invocationCallOrder[0] ?? 0);
  });

  it('zooms the webview', async () => {
    await createTauriPlatform().setZoom(1.25);
    expect(native.setZoom).toHaveBeenCalledWith(1.25);
  });

  it('opens only allowlisted URLs, as a noopener new window for the Rust guard (no IPC)', async () => {
    // noopener: window.open returns null even when it opened, so the adapter must not read the result.
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    const platform = createTauriPlatform();
    await expect(platform.openExternal('https://example.com/a')).resolves.toBe(true);
    await expect(platform.openExternal('mailto:a@example.com?bcc=x&subject=s')).resolves.toBe(true);
    await expect(platform.openExternal('file:///etc/passwd')).resolves.toBe(false);
    expect(open.mock.calls).toEqual([
      ['https://example.com/a', '_blank', 'noopener,noreferrer'],
      ['mailto:a@example.com?subject=s', '_blank', 'noopener,noreferrer'],
    ]);
    expect(native.warn).toHaveBeenCalledWith('external.refused');
    open.mockRestore();
  });

  it("refuses the app's own pages like Rust's guard does (Windows serves the app over http://tauri.localhost)", async () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    const platform = createTauriPlatform();
    await expect(platform.openExternal(`${window.location.origin}/settings`)).resolves.toBe(false);
    await expect(platform.openExternal('/settings')).resolves.toBe(false);
    expect(open).not.toHaveBeenCalled();
    expect(native.warn.mock.calls).toEqual([['external.refused'], ['external.refused']]);
    open.mockRestore();
  });

  it('logs structured lines through plugin-log at the matching level', () => {
    const platform = createTauriPlatform();
    platform.log('info', 'a.event', { n: 1 });
    platform.log('warn', 'b.event');
    platform.log('error', 'c.event', { kind: 'x y' });
    expect(native.info).toHaveBeenCalledWith('a.event n=1');
    expect(native.warn).toHaveBeenCalledWith('b.event');
    expect(native.error).toHaveBeenCalledWith('c.event kind="x y"');
  });

  it('never throws from log when the plugin rejects', async () => {
    native.info.mockRejectedValueOnce(new Error('ipc down'));
    expect(() => {
      createTauriPlatform().log('info', 'a.event');
    }).not.toThrow();
    await Promise.resolve();
  });
});

describe('external anchors (WebKitGTK never hands their new-window request to on_new_window)', () => {
  const added: HTMLElement[] = [];
  afterEach(() => {
    for (const element of added.splice(0)) element.remove();
    vi.restoreAllMocks();
  });

  /** An anchor shaped like LinkBase's external links, with a child to click (the label). */
  function externalLink(
    href: string,
    target: string | null = '_blank',
  ): { link: HTMLAnchorElement; label: Element; seen: { prevented?: boolean } } {
    const link = document.createElement('a');
    link.href = href;
    if (target !== null) {
      link.target = target;
      link.rel = 'noopener noreferrer';
    }
    const label = document.createElement('span');
    label.textContent = 'guide';
    link.append(label);
    document.body.append(link);
    added.push(link);
    // Runs after the document's capture listener: records what it decided, then keeps jsdom from navigating.
    const seen: { prevented?: boolean } = {};
    link.addEventListener('click', (event) => {
      seen.prevented = event.defaultPrevented;
      event.preventDefault();
    });
    return { link, label, seen };
  }

  function activate(target: Element, init: MouseEventInit & { type?: 'click' | 'auxclick' } = {}): MouseEvent {
    const event = new MouseEvent(init.type ?? 'click', { bubbles: true, cancelable: true, button: 0, ...init });
    target.dispatchEvent(event);
    return event;
  }

  it('routes a click on a target=_blank link through openExternal: the allowlist, then a noopener window.open', () => {
    createTauriPlatform();
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    const { label, seen } = externalLink('https://example.com/docs/guide');
    activate(label);
    // Cancelled before the anchor itself sees it: the engine's own new-window handling never runs.
    expect(seen.prevented).toBe(true);
    expect(open.mock.calls).toEqual([['https://example.com/docs/guide', '_blank', 'noopener,noreferrer']]);
  });

  it('refuses what the allowlist refuses: nothing opens and the refusal is logged', () => {
    createTauriPlatform();
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    const { label, seen } = externalLink('https://user:secret@example.invalid/x');
    activate(label);
    expect(seen.prevented).toBe(true);
    expect(open).not.toHaveBeenCalled();
    expect(native.warn).toHaveBeenCalledWith('external.refused');
  });

  it('routes modifier clicks, keyboard activation (a click) and middle clicks; not other buttons', () => {
    createTauriPlatform();
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    const { link, label } = externalLink('mailto:a@example.com?subject=Hello%20world&cc=x@example.com');
    activate(label, { ctrlKey: true });
    activate(link, { detail: 0 });
    activate(label, { type: 'auxclick', button: 1 });
    expect(activate(label, { type: 'auxclick', button: 2 }).defaultPrevented).toBe(false);
    expect(open.mock.calls).toEqual(
      Array.from({ length: 3 }, () => ['mailto:a@example.com?subject=Hello%20world', '_blank', 'noopener,noreferrer']),
    );
  });

  it('leaves in-app links and activations something already cancelled alone', () => {
    createTauriPlatform();
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    const inApp = externalLink('https://tauri.localhost/chat', null);
    const external = externalLink('https://example.com/');
    activate(inApp.label);
    expect(inApp.seen.prevented).toBe(false);
    const cancel = (event: Event): void => {
      event.preventDefault();
    };
    window.addEventListener('click', cancel, { capture: true });
    try {
      activate(external.label);
    } finally {
      window.removeEventListener('click', cancel, { capture: true });
    }
    expect(open).not.toHaveBeenCalled();
  });

  it('installs one listener per document, however many adapters are created', () => {
    createTauriPlatform();
    createTauriPlatform();
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    activate(externalLink('https://example.com/once').label);
    expect(open).toHaveBeenCalledTimes(1);
  });

  it('can be uninstalled (and installed again) on another document', () => {
    const other = document.implementation.createHTMLDocument('other');
    const opened: string[] = [];
    const uninstall = routeNewWindowLinks(other, (url) => opened.push(url));
    expect(routeNewWindowLinks(other, () => undefined)).toBeTypeOf('function');
    const link = other.createElement('a');
    link.href = 'https://example.com/other';
    link.target = '_blank';
    other.body.append(link);
    link.addEventListener('click', (event) => {
      event.preventDefault();
    });
    activate(link);
    uninstall();
    activate(link);
    expect(opened).toEqual(['https://example.com/other']);
  });
});
