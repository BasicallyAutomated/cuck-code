import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createShortcutRegistry,
  detectOpenPopups,
  formatChord,
  matchesChord,
  parseChord,
  toAriaKeyShortcuts,
  type PopupKind,
  type ShortcutKeyEvent,
  type ShortcutRegistryOptions,
} from './keyboard.ts';

interface KeyInit {
  key: string;
  code?: string;
  ctrl?: boolean;
  meta?: boolean;
  alt?: boolean;
  shift?: boolean;
  altGraph?: boolean;
  repeat?: boolean;
  isComposing?: boolean;
  keyCode?: number;
  type?: string;
  defaultPrevented?: boolean;
}

/** Synthetic keydown (structural), so every engine quirk can be expressed exactly. */
function key(init: KeyInit): ShortcutKeyEvent & { prevented: boolean } {
  const event = {
    type: init.type ?? 'keydown',
    key: init.key,
    code: init.code ?? '',
    ctrlKey: init.ctrl ?? false,
    metaKey: init.meta ?? false,
    altKey: init.alt ?? false,
    shiftKey: init.shift ?? false,
    repeat: init.repeat ?? false,
    isComposing: init.isComposing ?? false,
    keyCode: init.keyCode ?? 0,
    defaultPrevented: init.defaultPrevented ?? false,
    prevented: false,
    getModifierState: (name: string) => name === 'AltGraph' && init.altGraph === true,
    preventDefault() {
      event.prevented = true;
    },
  };
  return event;
}

/**
 * Markup Base UI 1.8.0 renders, captured from its components rendered in jsdom (ids, styles, focus guards
 * and text trimmed; every attribute the heuristic could read is kept).
 */
const BASE_UI = {
  toast:
    '<div role="region" aria-live="polite" aria-atomic="false" aria-relevant="additions text">' +
    '<div role="dialog" tabindex="0" aria-modal="false"><h2></h2></div></div>',
  toastHighPriority:
    '<div role="region" aria-live="polite" aria-atomic="false" aria-relevant="additions text">' +
    '<div role="alertdialog" tabindex="0" aria-modal="false" aria-hidden="true"><h2></h2></div></div>' +
    '<div><div role="alert" aria-atomic="true"><div></div></div></div>',
  dialog: '<div data-open="" role="dialog" tabindex="-1" data-base-ui-focusable=""></div>',
  dialogClosedKeptMounted: '<div data-closed="" role="dialog" tabindex="-1" data-base-ui-focusable="" hidden=""></div>',
  alertDialog: '<div data-open="" role="alertdialog" tabindex="-1" data-base-ui-focusable=""></div>',
  popover:
    '<div data-open="" data-side="bottom" data-align="center" role="presentation">' +
    '<div data-open="" data-side="bottom" data-align="center" role="dialog" tabindex="-1"></div></div>',
  popoverClosedKeptMounted:
    '<div data-closed="" data-side="bottom" data-align="center" role="presentation" hidden="">' +
    '<div data-closed="" data-side="bottom" data-align="center" role="dialog" tabindex="-1"></div></div>',
  /** Exit transition: closed but still mounted and shown until the animation ends. */
  popoverClosing:
    '<div data-closed="" data-side="bottom" data-align="center" role="presentation">' +
    '<div data-closed="" data-ending-style="" data-side="bottom" data-align="center" role="dialog"></div></div>',
  menu:
    '<div data-open="" data-side="bottom" data-align="center" role="presentation">' +
    '<div data-side="bottom" data-align="center" data-open="" tabindex="-1" role="menu">' +
    '<div role="menuitem" tabindex="-1"></div></div></div>',
  select:
    '<div data-open="" data-side="bottom" data-align="center" role="presentation">' +
    '<div data-open="" data-side="bottom" data-align="center" tabindex="-1" role="listbox">' +
    '<div role="option" aria-selected="false" tabindex="-1"></div></div></div>',
  tooltip:
    '<div data-open="" data-side="top" data-align="center" role="presentation">' +
    '<div data-open="" data-side="top" data-align="center" tabindex="-1"></div></div>',
} as const;

/** Replaces the body with constant fixture markup (a DOMParser document is inert: nothing in it runs). */
function mount(...fragments: string[]): void {
  const parsed = new DOMParser().parseFromString(`<body>${fragments.join('')}</body>`, 'text/html');
  document.body.replaceChildren(...Array.from(parsed.body.childNodes, (node) => document.importNode(node, true)));
}

describe('parseChord', () => {
  it('maps Mod to Command on Apple platforms and Control elsewhere', () => {
    expect(parseChord('Mod+K', 'macos')).toMatchObject({ meta: true, ctrl: false, key: 'k' });
    expect(parseChord('Mod+K', 'ios')).toMatchObject({ meta: true, ctrl: false });
    for (const os of ['windows', 'linux', 'android', 'unknown'] as const) {
      expect(parseChord('Mod+K', os)).toMatchObject({ meta: false, ctrl: true, key: 'k' });
    }
  });

  it('accepts modifier and key aliases case-insensitively', () => {
    expect(parseChord('cmd+option+shift+o', 'macos')).toEqual({
      ctrl: false,
      alt: true,
      shift: true,
      meta: true,
      key: 'o',
      produced: false,
    });
    expect(parseChord('Control+Esc', 'linux')).toMatchObject({ ctrl: true, key: 'Escape' });
    expect(parseChord('Shift+Space', 'linux')).toMatchObject({ shift: true, key: ' ' });
    expect(parseChord('Up', 'linux').key).toBe('ArrowUp');
    expect(parseChord('PageDown', 'linux').key).toBe('PageDown');
    expect(parseChord('Return', 'linux').key).toBe('Enter');
    expect(parseChord('f5', 'linux').key).toBe('F5');
  });

  it('marks digits and punctuation as produced characters', () => {
    expect(parseChord('Mod+=', 'linux')).toMatchObject({ key: '=', produced: true });
    expect(parseChord('Mod+0', 'linux')).toMatchObject({ key: '0', produced: true });
    expect(parseChord('Mod+/', 'linux')).toMatchObject({ key: '/', produced: true });
    expect(parseChord('Mod+K', 'linux').produced).toBe(false);
  });

  it("names the '+' key as 'Plus' or a trailing '++'", () => {
    expect(parseChord('Mod++', 'linux')).toMatchObject({ ctrl: true, key: '+', produced: true });
    expect(parseChord('Mod+Plus', 'linux')).toMatchObject({ ctrl: true, key: '+' });
    expect(parseChord('+', 'linux').key).toBe('+');
  });

  it.each([
    ['Hyper+K', /unknown modifier/],
    ['Mod+Banana', /unknown key/],
    ['Mod++K', /empty segment/],
    ['', /empty segment/],
    ['Mod+Shift', /non-modifier key/],
    ['Mod+é', /ASCII only/],
    ['Mod+Shift+/', /layout-dependent/],
    ['Shift+1', /layout-dependent/],
  ])('rejects %j', (chord, message) => {
    expect(() => parseChord(chord, 'linux')).toThrow(message);
  });
});

describe('matchesChord', () => {
  const mac = (chord: string) => parseChord(chord, 'macos');
  const win = (chord: string) => parseChord(chord, 'windows');

  it('matches Mod as Command on mac and Control elsewhere, never both', () => {
    expect(matchesChord(mac('Mod+K'), key({ key: 'k', code: 'KeyK', meta: true }))).toBe(true);
    expect(matchesChord(mac('Mod+K'), key({ key: 'k', code: 'KeyK', ctrl: true }))).toBe(false);
    expect(matchesChord(win('Mod+K'), key({ key: 'k', code: 'KeyK', ctrl: true }))).toBe(true);
    expect(matchesChord(win('Mod+K'), key({ key: 'k', code: 'KeyK', meta: true }))).toBe(false);
    expect(matchesChord(win('Mod+K'), key({ key: 'k', code: 'KeyK', ctrl: true, meta: true }))).toBe(false);
  });

  it('requires exact modifiers (no extra Alt or Shift for letters)', () => {
    expect(matchesChord(win('Mod+K'), key({ key: 'k', ctrl: true, alt: true }))).toBe(false);
    expect(matchesChord(win('Mod+K'), key({ key: 'K', ctrl: true, shift: true }))).toBe(false);
    expect(matchesChord(win('Mod+Shift+K'), key({ key: 'K', code: 'KeyK', ctrl: true, shift: true }))).toBe(true);
    expect(matchesChord(win('Mod+Shift+K'), key({ key: 'k', code: 'KeyK', ctrl: true }))).toBe(false);
  });

  it('matches event.key first: Dvorak/AZERTY users press the letter they see', () => {
    // Dvorak: the 'o' character sits on the physical S key.
    expect(matchesChord(win('Mod+O'), key({ key: 'o', code: 'KeyS', ctrl: true }))).toBe(true);
    expect(matchesChord(win('Mod+S'), key({ key: 'o', code: 'KeyS', ctrl: true }))).toBe(false);
    // AZERTY: 'a' on the physical Q key.
    expect(matchesChord(win('Mod+A'), key({ key: 'a', code: 'KeyQ', ctrl: true }))).toBe(true);
  });

  it('falls back to event.code for non-ASCII keys (Cyrillic, Greek)', () => {
    expect(matchesChord(win('Mod+O'), key({ key: 'щ', code: 'KeyO', ctrl: true }))).toBe(true);
    expect(matchesChord(win('Mod+K'), key({ key: 'κ', code: 'KeyK', ctrl: true }))).toBe(true);
    expect(matchesChord(win('Mod+K'), key({ key: 'щ', code: 'KeyO', ctrl: true }))).toBe(false);
  });

  it('falls back to event.code for macOS Option characters and dead keys', () => {
    expect(matchesChord(mac('Mod+Alt+O'), key({ key: 'ø', code: 'KeyO', meta: true, alt: true }))).toBe(true);
    expect(matchesChord(mac('Alt+N'), key({ key: 'Dead', code: 'KeyN', alt: true }))).toBe(true);
    expect(matchesChord(mac('Alt+N'), key({ key: 'Unidentified', code: 'KeyN', alt: true }))).toBe(true);
  });

  it('matches punctuation by the produced character, ignoring Shift (German "/" is Shift+7)', () => {
    expect(matchesChord(win('Mod+/'), key({ key: '/', code: 'Digit7', ctrl: true, shift: true }))).toBe(true);
    expect(matchesChord(win('Mod+/'), key({ key: '/', code: 'Slash', ctrl: true }))).toBe(true);
    // The physical Slash key produces '-' on German layouts: no match.
    expect(matchesChord(win('Mod+/'), key({ key: '-', code: 'Slash', ctrl: true }))).toBe(false);
    expect(matchesChord(win('Mod+?'), key({ key: '?', code: 'Slash', ctrl: true, shift: true }))).toBe(true);
  });

  it('zoom keys work across layouts without double-firing', () => {
    const zoomIn = win('Mod+=');
    const zoomOut = win('Mod+-');
    const reset = win('Mod+0');
    // US: '=' unshifted.
    expect(matchesChord(zoomIn, key({ key: '=', code: 'Equal', ctrl: true }))).toBe(true);
    // German: '=' is Shift+0 → zoom in, NOT reset.
    const germanEquals = key({ key: '=', code: 'Digit0', ctrl: true, shift: true });
    expect(matchesChord(zoomIn, germanEquals)).toBe(true);
    expect(matchesChord(reset, germanEquals)).toBe(false);
    // AZERTY: unshifted Digit0 produces 'à' (non-ASCII) → code fallback → reset.
    expect(matchesChord(reset, key({ key: 'à', code: 'Digit0', ctrl: true }))).toBe(true);
    // AZERTY: Shift+Digit0 produces '0' → reset (Shift ignored for produced characters).
    expect(matchesChord(reset, key({ key: '0', code: 'Digit0', ctrl: true, shift: true }))).toBe(true);
    // AZERTY: '-' is unshifted on Digit6.
    expect(matchesChord(zoomOut, key({ key: '-', code: 'Digit6', ctrl: true }))).toBe(true);
    // An ASCII character on another physical key never falls back to the code.
    expect(matchesChord(reset, key({ key: '&', code: 'Digit1', ctrl: true }))).toBe(false);
  });

  it('never matches a modifier keydown on its own', () => {
    expect(matchesChord(win('Mod+K'), key({ key: 'Control', code: 'ControlLeft', ctrl: true }))).toBe(false);
  });

  it('matches named keys with exact Shift', () => {
    expect(matchesChord(win('Escape'), key({ key: 'Escape', code: 'Escape' }))).toBe(true);
    expect(matchesChord(win('Escape'), key({ key: 'Esc' }))).toBe(true);
    expect(matchesChord(win('Shift+Space'), key({ key: ' ', code: 'Space', shift: true }))).toBe(true);
    expect(matchesChord(win('Space'), key({ key: ' ', code: 'Space', shift: true }))).toBe(false);
    expect(matchesChord(win('Shift+Enter'), key({ key: 'Enter', shift: true }))).toBe(true);
    expect(matchesChord(win('Enter'), key({ key: 'Enter', shift: true }))).toBe(false);
  });
});

describe('formatChord', () => {
  it('orders modifiers Control, Option, Shift, Command and uses the apple style on mac', () => {
    expect(formatChord('Mod+Shift+Alt+Ctrl+K', 'macos')).toEqual({
      style: 'apple',
      parts: [
        { kind: 'modifier', modifier: 'ctrl' },
        { kind: 'modifier', modifier: 'alt' },
        { kind: 'modifier', modifier: 'shift' },
        { kind: 'modifier', modifier: 'meta' },
        { kind: 'text', text: 'K' },
      ],
    });
  });

  it('renders Mod as Ctrl in the standard style elsewhere', () => {
    expect(formatChord('Mod+Shift+O', 'windows')).toEqual({
      style: 'standard',
      parts: [
        { kind: 'modifier', modifier: 'ctrl' },
        { kind: 'modifier', modifier: 'shift' },
        { kind: 'text', text: 'O' },
      ],
    });
  });

  it('leaves named keys symbolic for the catalog and prints characters verbatim', () => {
    expect(formatChord('Enter', 'linux').parts).toEqual([{ kind: 'named', key: 'Enter' }]);
    expect(formatChord('Esc', 'linux').parts).toEqual([{ kind: 'named', key: 'Escape' }]);
    expect(formatChord('Shift+Space', 'linux').parts.at(-1)).toEqual({ kind: 'named', key: 'Space' });
    expect(formatChord('Up', 'linux').parts).toEqual([{ kind: 'named', key: 'ArrowUp' }]);
    expect(formatChord('F5', 'linux').parts).toEqual([{ kind: 'text', text: 'F5' }]);
    expect(formatChord('Mod+=', 'linux').parts.at(-1)).toEqual({ kind: 'text', text: '=' });
    expect(formatChord('Mod++', 'linux').parts.at(-1)).toEqual({ kind: 'text', text: '+' });
  });
});

describe('toAriaKeyShortcuts', () => {
  it('uses ARIA modifier names and Meta for Mod on mac', () => {
    expect(toAriaKeyShortcuts(['Mod+Shift+O'], 'macos')).toBe('Shift+Meta+O');
    expect(toAriaKeyShortcuts(['Mod+Shift+O'], 'windows')).toBe('Control+Shift+O');
  });

  it('joins alternatives with spaces and spells Space and Plus', () => {
    expect(toAriaKeyShortcuts(['Mod++', 'Mod+='], 'linux')).toBe('Control+Plus Control+=');
    expect(toAriaKeyShortcuts(['Shift+Space', 'Escape'], 'linux')).toBe('Shift+Space Escape');
  });
});

describe('createShortcutRegistry', () => {
  afterEach(() => {
    document.body.replaceChildren();
  });

  function setup(overrides: Partial<ShortcutRegistryOptions> = {}, popups: PopupKind[] = []) {
    const registry = createShortcutRegistry({
      runtime: 'web',
      os: 'windows',
      getOpenPopups: () => popups,
      ...overrides,
    });
    const handler = vi.fn();
    return { registry, handler };
  }

  it('fires the handler and prevents the default action', () => {
    const { registry, handler } = setup();
    registry.register({ id: 'palette', bindings: { default: 'Mod+K' }, handler });
    const event = key({ key: 'k', code: 'KeyK', ctrl: true });
    expect(registry.handleKeyDown(event)).toBe(true);
    expect(handler).toHaveBeenCalledWith({ id: 'palette', event, runtime: 'web', os: 'windows' });
    expect(event.prevented).toBe(true);
  });

  it('can leave the default action alone', () => {
    const { registry, handler } = setup();
    registry.register({ id: 'peek', bindings: { default: 'Mod+K' }, handler, preventDefault: false });
    const event = key({ key: 'k', ctrl: true });
    expect(registry.handleKeyDown(event)).toBe(true);
    expect(event.prevented).toBe(false);
  });

  it('acts on keydown only', () => {
    const { registry, handler } = setup();
    registry.register({ id: 'palette', bindings: { default: 'Mod+K' }, handler });
    expect(registry.handleKeyDown(key({ key: 'k', ctrl: true, type: 'keyup' }))).toBe(false);
    expect(registry.handleKeyDown(key({ key: 'k', ctrl: true, type: 'keypress' }))).toBe(false);
    expect(handler).not.toHaveBeenCalled();
  });

  it('ignores events a focused widget already handled', () => {
    const { registry, handler } = setup();
    registry.register({ id: 'stop', bindings: { default: 'Escape' }, handler });
    expect(registry.handleKeyDown(key({ key: 'Escape', defaultPrevented: true }))).toBe(false);
    expect(handler).not.toHaveBeenCalled();
  });

  describe('AltGr and the AltGraph modifier state', () => {
    it('ignores AltGr input on Windows (reported as Ctrl+Alt plus AltGraph)', () => {
      const { registry, handler } = setup();
      registry.register({ id: 'odd', bindings: { default: 'Ctrl+Alt+Q' }, handler });
      registry.register({ id: 'odd-a', bindings: { default: 'Ctrl+Alt+A' }, handler });
      // German AltGr+Q types '@'.
      expect(registry.handleKeyDown(key({ key: '@', code: 'KeyQ', ctrl: true, alt: true, altGraph: true }))).toBe(
        false,
      );
      // Polish AltGr+A types 'ą': non-ASCII, so without the guard the code fallback would match Ctrl+Alt+A.
      expect(registry.handleKeyDown(key({ key: 'ą', code: 'KeyA', ctrl: true, alt: true, altGraph: true }))).toBe(
        false,
      );
      expect(handler).not.toHaveBeenCalled();
    });

    it('Ctrl+Alt chords fire in Chromium on Windows but never in Gecko (a documented limitation)', () => {
      const { registry, handler } = setup();
      registry.register({ id: 'odd', bindings: { default: 'Ctrl+Alt+Q' }, handler });
      // Chromium / WebView2 report AltGraph only for the AltGr key itself.
      expect(registry.handleKeyDown(key({ key: 'q', code: 'KeyQ', ctrl: true, alt: true }))).toBe(true);
      // Gecko reports AltGraph for any Ctrl+Alt press on Windows, so it is indistinguishable from AltGr.
      expect(registry.handleKeyDown(key({ key: 'q', code: 'KeyQ', ctrl: true, alt: true, altGraph: true }))).toBe(
        false,
      );
      expect(handler).toHaveBeenCalledTimes(1);
    });

    it.each(['macos', 'ios'] as const)('fires Option chords on %s whether or not AltGraph is reported', (os) => {
      const { registry, handler } = setup({ os });
      registry.register({ id: 'alt-n', bindings: { default: 'Alt+N' }, handler });
      registry.register({ id: 'mod-alt-o', bindings: { default: 'Mod+Alt+O' }, handler });
      // WebKit/Chromium: Option is plain Alt.
      expect(registry.handleKeyDown(key({ key: 'Dead', code: 'KeyN', alt: true }))).toBe(true);
      // Gecko: Option also reports AltGraph; Option+N is a dead key, Cmd+Option+O types 'ø'.
      expect(registry.handleKeyDown(key({ key: 'Dead', code: 'KeyN', alt: true, altGraph: true }))).toBe(true);
      expect(registry.handleKeyDown(key({ key: 'ø', code: 'KeyO', meta: true, alt: true, altGraph: true }))).toBe(true);
      expect(handler.mock.calls.map((call) => (call[0] as { id: string }).id)).toEqual(['alt-n', 'alt-n', 'mod-alt-o']);
    });
  });

  describe('IME', () => {
    it('blocks shortcuts while composing (isComposing)', () => {
      const { registry, handler } = setup();
      registry.register({ id: 'send', bindings: { default: 'Enter' }, handler });
      expect(registry.handleKeyDown(key({ key: 'Enter', isComposing: true }))).toBe(false);
      expect(handler).not.toHaveBeenCalled();
    });

    it('blocks Escape that cancels a candidate under the WebKit ordering (keyCode 229)', () => {
      const { registry, handler } = setup();
      registry.register({ id: 'stop', bindings: { default: 'Escape' }, handler });
      expect(registry.handleKeyDown(key({ key: 'Escape', keyCode: 229, isComposing: false }))).toBe(false);
      expect(handler).not.toHaveBeenCalled();
    });

    it('blocks shortcuts while the composition flag is set', () => {
      const composition = { current: true };
      const { registry, handler } = setup({ composition });
      registry.register({ id: 'send', bindings: { default: 'Enter' }, handler });
      expect(registry.handleKeyDown(key({ key: 'Enter' }))).toBe(false);
      composition.current = false;
      expect(registry.handleKeyDown(key({ key: 'Enter' }))).toBe(true);
    });

    it('lets an entry opt in with allowInIme', () => {
      const { registry, handler } = setup();
      registry.register({ id: 'zoom', bindings: { default: 'Mod+=' }, handler, allowInIme: true });
      expect(registry.handleKeyDown(key({ key: '=', ctrl: true, keyCode: 229 }))).toBe(true);
    });
  });

  it('ignores auto-repeat unless the entry allows it', () => {
    const { registry, handler } = setup();
    const zoom = vi.fn();
    registry.register({ id: 'new', bindings: { default: 'Mod+N' }, handler });
    registry.register({ id: 'zoom', bindings: { default: 'Mod+=' }, handler: zoom, allowRepeat: true });
    expect(registry.handleKeyDown(key({ key: 'n', ctrl: true, repeat: true }))).toBe(false);
    expect(registry.handleKeyDown(key({ key: '=', ctrl: true, repeat: true }))).toBe(true);
    expect(zoom).toHaveBeenCalledTimes(1);
  });

  it('yields to open dialogs, menus and popovers by default', () => {
    const popups: PopupKind[] = [];
    const { registry, handler } = setup({ getOpenPopups: () => popups });
    registry.register({ id: 'stop', bindings: { default: 'Escape' }, handler });
    for (const kind of ['dialog', 'menu', 'popover'] as const) {
      popups.splice(0, popups.length, kind);
      expect(registry.handleKeyDown(key({ key: 'Escape' }))).toBe(false);
    }
    popups.length = 0;
    expect(registry.handleKeyDown(key({ key: 'Escape' }))).toBe(true);
  });

  it('honours a custom yieldTo list', () => {
    const { registry, handler } = setup({}, ['menu']);
    registry.register({ id: 'zoom', bindings: { default: 'Mod+0' }, handler, yieldTo: ['dialog'] });
    expect(registry.handleKeyDown(key({ key: '0', ctrl: true }))).toBe(true);
    const other = setup({}, ['dialog']);
    other.registry.register({ id: 'zoom', bindings: { default: 'Mod+0' }, handler: other.handler, yieldTo: [] });
    expect(other.registry.handleKeyDown(key({ key: '0', ctrl: true }))).toBe(true);
  });

  it('only queries open popups when a chord matched', () => {
    const getOpenPopups = vi.fn((): PopupKind[] => []);
    const { registry, handler } = setup({ getOpenPopups });
    registry.register({ id: 'stop', bindings: { default: 'Escape' }, handler });
    registry.handleKeyDown(key({ key: 'a' }));
    expect(getOpenPopups).not.toHaveBeenCalled();
    registry.handleKeyDown(key({ key: 'Escape' }));
    expect(getOpenPopups).toHaveBeenCalledTimes(1);
  });

  it('checks `when` and falls through to the next matching entry', () => {
    const { registry } = setup();
    const composerStop = vi.fn();
    const closePanel = vi.fn();
    registry.register({ id: 'stop', bindings: { default: 'Escape' }, when: () => false, handler: composerStop });
    registry.register({ id: 'panel', bindings: { default: 'Escape' }, handler: closePanel });
    expect(registry.handleKeyDown(key({ key: 'Escape' }))).toBe(true);
    expect(composerStop).not.toHaveBeenCalled();
    expect(closePanel).toHaveBeenCalledTimes(1);
  });

  it('binds per runtime: web avoids browser-reserved chords, Tauri keeps Mod+N', () => {
    const bindings = { web: 'Mod+Shift+O', tauri: 'Mod+N' };
    const web = setup({ runtime: 'web' });
    web.registry.register({ id: 'new-chat', bindings, handler: web.handler });
    expect(web.registry.handleKeyDown(key({ key: 'n', ctrl: true }))).toBe(false);
    expect(web.registry.handleKeyDown(key({ key: 'O', ctrl: true, shift: true }))).toBe(true);

    const tauri = setup({ runtime: 'tauri', os: 'macos' });
    tauri.registry.register({ id: 'new-chat', bindings, handler: tauri.handler });
    expect(tauri.registry.handleKeyDown(key({ key: 'n', meta: true }))).toBe(true);
    expect(tauri.registry.chordsFor('new-chat')).toEqual(['Mod+N']);
    expect(tauri.registry.ariaKeyShortcuts('new-chat')).toBe('Meta+N');
  });

  it('uses the default bindings where a runtime has none, and supports alternatives', () => {
    const { registry, handler } = setup({ runtime: 'tauri' });
    registry.register({ id: 'zoom-in', bindings: { default: ['Mod+=', 'Mod++'] }, handler });
    expect(registry.chordsFor('zoom-in')).toEqual(['Mod+=', 'Mod++']);
    expect(registry.handleKeyDown(key({ key: '+', ctrl: true, shift: true }))).toBe(true);
    expect(registry.ariaKeyShortcuts('zoom-in')).toBe('Control+= Control+Plus');
    registry.register({ id: 'web-only', bindings: { web: 'Mod+J' }, handler });
    expect(registry.chordsFor('web-only')).toEqual([]);
    expect(registry.ariaKeyShortcuts('web-only')).toBe('');
    expect(registry.ariaKeyShortcuts('missing')).toBe('');
  });

  it('rejects duplicate ids and malformed chords at registration', () => {
    const { registry, handler } = setup();
    registry.register({ id: 'a', bindings: { default: 'Mod+K' }, handler });
    expect(() => registry.register({ id: 'a', bindings: { default: 'Mod+J' }, handler })).toThrow(/already registered/);
    expect(() => registry.register({ id: 'b', bindings: { default: 'Mod+Shift+/' }, handler })).toThrow();
  });

  it('rejects a chord another unconditional shortcut already binds, on this runtime', () => {
    const { registry, handler } = setup();
    registry.register({ id: 'palette', bindings: { default: 'Mod+K' }, handler });
    expect(() => registry.register({ id: 'search', bindings: { default: 'Ctrl+K' }, handler })).toThrow(
      /"Ctrl\+K" is already bound to "palette" on web/,
    );
    // Any alternative of the new entry counts, and the refused entry is not registered.
    expect(() => registry.register({ id: 'jump', bindings: { default: ['Mod+J', 'mod+k'] }, handler })).toThrow(
      /already bound to "palette"/,
    );
    expect(registry.list().map((entry) => entry.id)).toEqual(['palette']);
    // Bound on another runtime only: no conflict here.
    registry.register({ id: 'native-only', bindings: { web: 'Mod+L', tauri: 'Mod+K' }, handler });
    // A different chord on the same key is no conflict either.
    registry.register({ id: 'palette-shift', bindings: { default: 'Mod+Shift+K' }, handler });
  });

  it('frees a chord when its shortcut unregisters', () => {
    const { registry, handler } = setup();
    const off = registry.register({ id: 'a', bindings: { default: 'Mod+K' }, handler });
    off();
    expect(() => registry.register({ id: 'b', bindings: { default: 'Mod+K' }, handler })).not.toThrow();
  });

  it('lets conditional shortcuts share a chord, tried before the unconditional fallback in any order', () => {
    const { registry } = setup();
    const panel = vi.fn();
    const stop = vi.fn();
    let streaming = false;
    registry.register({ id: 'panel', bindings: { default: 'Escape' }, handler: panel });
    registry.register({ id: 'stop', bindings: { default: 'Escape' }, when: () => streaming, handler: stop });
    streaming = true;
    registry.handleKeyDown(key({ key: 'Escape' }));
    expect(stop).toHaveBeenCalledTimes(1);
    expect(panel).not.toHaveBeenCalled();
    streaming = false;
    registry.handleKeyDown(key({ key: 'Escape' }));
    expect(panel).toHaveBeenCalledTimes(1);
    // A second unconditional Escape could never fire: refused.
    expect(() => registry.register({ id: 'close', bindings: { default: 'Esc' }, handler: panel })).toThrow(
      /already bound to "panel"/,
    );
  });

  it('unregisters, and lists registrations in order', () => {
    const { registry, handler } = setup();
    const offA = registry.register({ id: 'a', bindings: { default: 'Mod+K' }, handler });
    registry.register({ id: 'b', bindings: { default: ['Escape'] }, handler });
    expect(registry.list()).toEqual([
      { id: 'a', chords: ['Mod+K'] },
      { id: 'b', chords: ['Escape'] },
    ]);
    offA();
    offA();
    expect(registry.list().map((entry) => entry.id)).toEqual(['b']);
    expect(registry.handleKeyDown(key({ key: 'k', ctrl: true }))).toBe(false);
  });

  it('attaches to real DOM keydown events (bubble phase) and detaches', () => {
    const registry = createShortcutRegistry({ runtime: 'web', os: 'linux', getOpenPopups: () => [] });
    const handler = vi.fn();
    registry.register({ id: 'palette', bindings: { default: 'Mod+K' }, handler });
    const input = document.createElement('input');
    document.body.append(input);
    const detach = registry.attach(document);

    const event = new KeyboardEvent('keydown', {
      key: 'k',
      code: 'KeyK',
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    });
    input.dispatchEvent(event);
    expect(handler).toHaveBeenCalledTimes(1);
    expect(event.defaultPrevented).toBe(true);

    // A widget that handles the key first wins.
    const stopper = (e: Event): void => {
      e.preventDefault();
    };
    input.addEventListener('keydown', stopper);
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true, cancelable: true }));
    expect(handler).toHaveBeenCalledTimes(1);
    input.removeEventListener('keydown', stopper);

    input.dispatchEvent(new KeyboardEvent('keyup', { key: 'k', ctrlKey: true, bubbles: true }));
    expect(handler).toHaveBeenCalledTimes(1);

    detach();
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true }));
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it('uses the DOM popup heuristic by default', () => {
    const registry = createShortcutRegistry({ runtime: 'web', os: 'linux' });
    const handler = vi.fn();
    registry.register({ id: 'stop', bindings: { default: 'Escape' }, handler });
    const menu = document.createElement('div');
    menu.setAttribute('role', 'menu');
    document.body.append(menu);
    expect(registry.handleKeyDown(key({ key: 'Escape' }))).toBe(false);
    menu.remove();
    expect(registry.handleKeyDown(key({ key: 'Escape' }))).toBe(true);
  });

  it('keeps shortcuts working while a toast is on screen (default heuristic, Base UI markup)', () => {
    const registry = createShortcutRegistry({ runtime: 'web', os: 'windows' });
    const handler = vi.fn();
    registry.register({ id: 'stop', bindings: { default: 'Escape' }, handler });
    mount(BASE_UI.toast);
    expect(registry.handleKeyDown(key({ key: 'Escape' }))).toBe(true);
    mount(BASE_UI.toastHighPriority);
    expect(registry.handleKeyDown(key({ key: 'Escape' }))).toBe(true);
    mount(BASE_UI.toast, BASE_UI.dialog);
    expect(registry.handleKeyDown(key({ key: 'Escape' }))).toBe(false);
    expect(handler).toHaveBeenCalledTimes(2);
  });

  it('tells Base UI popovers from dialogs, so a narrower yieldTo behaves', () => {
    const registry = createShortcutRegistry({ runtime: 'web', os: 'windows' });
    const onlyDialogs = vi.fn();
    const onlyPopovers = vi.fn();
    registry.register({ id: 'a', bindings: { default: 'Mod+J' }, handler: onlyDialogs, yieldTo: ['dialog'] });
    registry.register({ id: 'b', bindings: { default: 'Mod+K' }, handler: onlyPopovers, yieldTo: ['popover'] });
    const modJ = () => key({ key: 'j', code: 'KeyJ', ctrl: true });
    const modK = () => key({ key: 'k', code: 'KeyK', ctrl: true });

    mount(BASE_UI.popover);
    expect(registry.handleKeyDown(modJ())).toBe(true);
    expect(registry.handleKeyDown(modK())).toBe(false);
    mount(BASE_UI.dialog);
    expect(registry.handleKeyDown(modJ())).toBe(false);
    expect(registry.handleKeyDown(modK())).toBe(true);
    expect(onlyDialogs).toHaveBeenCalledTimes(1);
    expect(onlyPopovers).toHaveBeenCalledTimes(1);
  });
});

describe('detectOpenPopups', () => {
  afterEach(() => {
    document.body.replaceChildren();
  });

  describe('Base UI markup', () => {
    it.each([
      ['dialog', BASE_UI.dialog, ['dialog']],
      ['alert dialog', BASE_UI.alertDialog, ['dialog']],
      ['popover (anchored role=dialog)', BASE_UI.popover, ['popover']],
      ['menu', BASE_UI.menu, ['menu']],
      ['select', BASE_UI.select, ['popover']],
      ['toast', BASE_UI.toast, []],
      ['high-priority toast', BASE_UI.toastHighPriority, []],
      ['tooltip', BASE_UI.tooltip, []],
      ['closed dialog kept mounted', BASE_UI.dialogClosedKeptMounted, []],
      ['closed popover kept mounted', BASE_UI.popoverClosedKeptMounted, []],
      ['popover in its exit transition', BASE_UI.popoverClosing, []],
    ] as const)('%s', (_name, markup, expected) => {
      mount(markup);
      expect(detectOpenPopups()).toEqual(expected);
    });

    it('a toast next to an open dialog or popover does not change the result', () => {
      mount(BASE_UI.toast, BASE_UI.popover);
      expect(detectOpenPopups()).toEqual(['popover']);
      mount(BASE_UI.toastHighPriority, BASE_UI.dialog, BASE_UI.menu);
      expect(detectOpenPopups()).toEqual(['dialog', 'menu']);
    });
  });

  /** Appends `tag` with attributes (optionally inside a wrapper carrying `wrapperAttr`). */
  function add(tag: string, attrs: Record<string, string>, wrapperAttr?: string): void {
    const element = document.createElement(tag);
    for (const [name, value] of Object.entries(attrs)) element.setAttribute(name, value);
    if (wrapperAttr === undefined) {
      document.body.append(element);
      return;
    }
    const wrapper = document.createElement('div');
    wrapper.setAttribute(wrapperAttr, '');
    wrapper.append(element);
    document.body.append(wrapper);
  }

  it('finds dialogs, menus and open listbox popovers', () => {
    expect(detectOpenPopups()).toEqual([]);
    add('div', { role: 'dialog' });
    expect(detectOpenPopups()).toEqual(['dialog']);
    add('div', { role: 'menu' });
    add('div', { role: 'listbox', 'data-open': '' });
    expect(detectOpenPopups()).toEqual(['dialog', 'menu', 'popover']);
  });

  it('ignores hidden/inert subtrees, closed dialogs and persistent listboxes', () => {
    add('div', { role: 'dialog' }, 'hidden');
    add('div', { role: 'menu' }, 'inert');
    add('dialog', {});
    add('div', { role: 'listbox' });
    expect(detectOpenPopups()).toEqual([]);
    add('dialog', { open: '' });
    expect(detectOpenPopups()).toEqual(['dialog']);
  });
});
