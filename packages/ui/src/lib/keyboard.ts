/**
 * Keyboard shortcuts: chord parsing, cross-layout matching, a registry, and display/ARIA formatting.
 *
 * Chords are platform-neutral strings such as 'Mod+Shift+O', 'Escape', 'Mod+='. `Mod` is Command on
 * Apple platforms and Control elsewhere.
 *
 * Matching rules (each one fixes a real cross-engine / cross-layout failure):
 *  - keydown only: keyup is unreliable while Command is held on macOS.
 *  - events already handled (`defaultPrevented`) are ignored, so focused widgets (menus, the composer,
 *    dialogs) win over global shortcuts; attach the registry in the bubble phase.
 *  - AltGraph events are ignored outside Apple platforms: on Windows AltGr is reported as Ctrl+Alt and types
 *    characters (e.g. '@' on German layouts), which must never trigger Ctrl shortcuts. Apple platforms have
 *    no AltGr, but Gecko reports the AltGraph state for every Option press there, so the guard would drop
 *    all Alt chords; Option characters are handled by the `event.code` fallback below instead.
 *    Avoid Ctrl+Alt chords (which `Mod+Alt` is on Windows/Linux): they share AltGr's character layer, and
 *    Gecko on Windows reports AltGraph for any Ctrl+Alt press, so they never fire in Firefox on Windows
 *    (they do in Chromium, including WebView2).
 *  - `event.key` first (layout-aware: Dvorak/AZERTY users press the letter they see), then `event.code`
 *    when the key is non-ASCII (Cyrillic/Greek/… layouts, macOS Option characters, dead keys), mapped as
 *    its US-layout position.
 *  - Letters and named keys match Shift exactly. Digits and punctuation match the PRODUCED character and
 *    ignore Shift: '/' needs Shift on German layouts and digits need it on AZERTY. So Shift may not be
 *    combined with a digit or punctuation key in a chord (bind the produced character, e.g. 'Mod+?').
 *  - IME composition (see ime.ts) blocks shortcuts unless an entry opts in with `allowInIme`.
 *  - Entries yield while a dialog/menu/popover is open (`yieldTo`), so Escape closes the popup instead of,
 *    say, stopping a stream. Non-modal notifications (toasts) are not popups: they must not disable
 *    shortcuts while they are on screen.
 */
import type { OsName } from './platform-types.ts';
import { isImeComposing, type CompositionFlag } from './ime.ts';
import { isApplePlatform } from './platform-detect.ts';

export type ShortcutTarget = 'web' | 'tauri';
export type PopupKind = 'dialog' | 'menu' | 'popover';
export type Modifier = 'ctrl' | 'alt' | 'shift' | 'meta';

export const DEFAULT_YIELD_TO: readonly PopupKind[] = ['dialog', 'menu', 'popover'];

/** Named (non-character) keys, as KeyboardEvent.key values. */
export type NamedKey =
  | 'Enter'
  | 'Escape'
  | 'Space'
  | 'Tab'
  | 'Backspace'
  | 'Delete'
  | 'Insert'
  | 'ArrowUp'
  | 'ArrowDown'
  | 'ArrowLeft'
  | 'ArrowRight'
  | 'Home'
  | 'End'
  | 'PageUp'
  | 'PageDown';

export interface ParsedChord {
  readonly ctrl: boolean;
  readonly alt: boolean;
  readonly shift: boolean;
  readonly meta: boolean;
  /**
   * Normalized key: a lowercase letter, a digit or punctuation character, ' ' for Space, a NamedKey, or a
   * function key ('F5').
   */
  readonly key: string;
  /** Digit or punctuation: matched on the produced character with Shift ignored. */
  readonly produced: boolean;
}

/** The event fields matching reads (a DOM KeyboardEvent satisfies it). */
export interface ShortcutKeyEvent {
  readonly type: string;
  readonly key: string;
  readonly code: string;
  readonly ctrlKey: boolean;
  readonly altKey: boolean;
  readonly shiftKey: boolean;
  readonly metaKey: boolean;
  readonly repeat: boolean;
  readonly defaultPrevented: boolean;
  readonly isComposing: boolean;
  readonly keyCode?: number;
  getModifierState?(key: string): boolean;
  preventDefault(): void;
}

const MODIFIER_ALIASES: Readonly<Record<string, Modifier | 'mod'>> = {
  mod: 'mod',
  ctrl: 'ctrl',
  control: 'ctrl',
  alt: 'alt',
  option: 'alt',
  opt: 'alt',
  shift: 'shift',
  meta: 'meta',
  cmd: 'meta',
  command: 'meta',
};

const NAMED_ALIASES: Readonly<Record<string, NamedKey>> = {
  enter: 'Enter',
  return: 'Enter',
  escape: 'Escape',
  esc: 'Escape',
  space: 'Space',
  tab: 'Tab',
  backspace: 'Backspace',
  delete: 'Delete',
  del: 'Delete',
  insert: 'Insert',
  arrowup: 'ArrowUp',
  up: 'ArrowUp',
  arrowdown: 'ArrowDown',
  down: 'ArrowDown',
  arrowleft: 'ArrowLeft',
  left: 'ArrowLeft',
  arrowright: 'ArrowRight',
  right: 'ArrowRight',
  home: 'Home',
  end: 'End',
  pageup: 'PageUp',
  pagedown: 'PageDown',
};

const MODIFIER_KEY_NAMES = new Set(['Control', 'Shift', 'Alt', 'Meta', 'AltGraph', 'OS', 'Hyper', 'Super', 'Fn']);

/** Legacy `event.key` spellings (pre-standard engines) → standard names. */
const LEGACY_KEY_NAMES: Readonly<Record<string, string>> = {
  Esc: 'Escape',
  Spacebar: ' ',
  Up: 'ArrowUp',
  Down: 'ArrowDown',
  Left: 'ArrowLeft',
  Right: 'ArrowRight',
  Del: 'Delete',
};

/** US-layout characters for the physical `event.code` positions used by the non-ASCII fallback. */
const CODE_CHARS: Readonly<Record<string, string>> = {
  Minus: '-',
  Equal: '=',
  BracketLeft: '[',
  BracketRight: ']',
  Backslash: '\\',
  Semicolon: ';',
  Quote: "'",
  Backquote: '`',
  Comma: ',',
  Period: '.',
  Slash: '/',
  Space: ' ',
};

const FUNCTION_KEY = /^f([1-9]|1\d|2[0-4])$/i;

function isLetter(char: string): boolean {
  return /^[a-z]$/.test(char);
}

/** Single printable ASCII character other than a letter or space. */
function isProducedChar(char: string): boolean {
  return /^[!-~]$/.test(char) && !isLetter(char.toLowerCase());
}

function resolveKeyToken(token: string, chord: string): { key: string; produced: boolean } {
  if (token.length === 1) {
    const lower = token.toLowerCase();
    if (isLetter(lower)) return { key: lower, produced: false };
    if (isProducedChar(token)) return { key: token, produced: true };
    throw new Error(`Shortcut chord "${chord}": unsupported key "${token}" (ASCII only)`);
  }
  const lower = token.toLowerCase();
  if (lower === 'plus') return { key: '+', produced: true };
  const named = NAMED_ALIASES[lower];
  if (named !== undefined) return { key: named === 'Space' ? ' ' : named, produced: false };
  if (FUNCTION_KEY.test(token)) return { key: token.toUpperCase(), produced: false };
  throw new Error(`Shortcut chord "${chord}": unknown key "${token}"`);
}

/** Parses a chord for `os` (resolving `Mod`). Throws on malformed chords: they are developer constants. */
export function parseChord(chord: string, os: OsName): ParsedChord {
  const trimmed = chord.trim();
  // 'Mod++' names the '+' key; split the trailing '+' off before splitting on the separators.
  const endsWithPlusKey = trimmed.endsWith('++') || trimmed === '+';
  const body = endsWithPlusKey ? trimmed.slice(0, -1) : trimmed;
  const tokens = body.split('+').map((token) => token.trim());
  if (endsWithPlusKey) tokens[tokens.length - 1] = '+';
  if (tokens.some((token) => token === '')) throw new Error(`Shortcut chord "${chord}": empty segment`);
  const keyToken = tokens.pop();
  if (keyToken === undefined) throw new Error(`Shortcut chord "${chord}": missing key`);

  const mods = { ctrl: false, alt: false, shift: false, meta: false };
  for (const token of tokens) {
    const modifier = MODIFIER_ALIASES[token.toLowerCase()];
    if (modifier === undefined) throw new Error(`Shortcut chord "${chord}": unknown modifier "${token}"`);
    if (modifier === 'mod') {
      if (isApplePlatform(os)) mods.meta = true;
      else mods.ctrl = true;
    } else {
      mods[modifier] = true;
    }
  }
  if (MODIFIER_ALIASES[keyToken.toLowerCase()] !== undefined) {
    throw new Error(`Shortcut chord "${chord}": a chord must end with a non-modifier key`);
  }
  const { key, produced } = resolveKeyToken(keyToken, chord);
  if (produced && mods.shift) {
    throw new Error(`Shortcut chord "${chord}": Shift with "${key}" is layout-dependent; bind the produced character`);
  }
  return { ...mods, key, produced };
}

/** Normalized `event.key`: lowercase for single characters, standard names otherwise. */
function normalizeEventKey(key: string): string {
  const standard = LEGACY_KEY_NAMES[key] ?? key;
  return standard.length === 1 ? standard.toLowerCase() : standard;
}

/** US-layout character at the physical position (`KeyO` → 'o', `Digit7` → '7', `Slash` → '/'). */
function codeToChar(code: string): string | undefined {
  if (/^Key[A-Z]$/.test(code)) return code.slice(3).toLowerCase();
  if (/^Digit\d$/.test(code)) return code.slice(5);
  return CODE_CHARS[code];
}

/** Keys whose `event.key` says nothing about the shortcut: non-ASCII characters, dead keys, unknowns. */
function needsCodeFallback(key: string): boolean {
  if (key === 'Dead' || key === 'Unidentified') return true;
  return key.length === 1 && key.charCodeAt(0) > 0x7e;
}

export function matchesChord(chord: ParsedChord, event: ShortcutKeyEvent): boolean {
  if (event.ctrlKey !== chord.ctrl || event.metaKey !== chord.meta || event.altKey !== chord.alt) return false;
  if (!chord.produced && event.shiftKey !== chord.shift) return false;
  if (MODIFIER_KEY_NAMES.has(event.key)) return false;
  const key = normalizeEventKey(event.key);
  if (key === chord.key) return true;
  if (!needsCodeFallback(event.key)) return false;
  return codeToChar(event.code) === chord.key;
}

// ---------------------------------------------------------------------------------------------------
// Formatting (Kbd hints, aria-keyshortcuts)
// ---------------------------------------------------------------------------------------------------

/**
 * One rendered piece of a chord. Modifiers and named keys are symbolic: the Kbd component resolves their
 * glyphs/labels through the copy catalog (e.g. '⌘' with the accessible name "Command"), so no UI text
 * lives here. `text` parts render verbatim (letters, digits, punctuation, F-keys).
 */
export type KbdPart =
  | { readonly kind: 'modifier'; readonly modifier: Modifier }
  | { readonly kind: 'named'; readonly key: NamedKey }
  | { readonly kind: 'text'; readonly text: string };

export interface FormattedChord {
  /** 'apple': glyph modifiers without separators (⌃⌥⇧⌘K); 'standard': 'Ctrl+Shift+K' style. */
  readonly style: 'apple' | 'standard';
  readonly parts: readonly KbdPart[];
}

/** Apple HIG order is Control, Option, Shift, Command; the standard order is Ctrl, Alt, Shift, Meta. */
const MODIFIER_ORDER: readonly Modifier[] = ['ctrl', 'alt', 'shift', 'meta'];

function keyPart(key: string): KbdPart {
  if (key === ' ') return { kind: 'named', key: 'Space' };
  if (key.length === 1) return { kind: 'text', text: key.toUpperCase() };
  if (FUNCTION_KEY.test(key)) return { kind: 'text', text: key };
  return { kind: 'named', key: key as NamedKey };
}

export function formatChord(chord: string | ParsedChord, os: OsName): FormattedChord {
  const parsed = typeof chord === 'string' ? parseChord(chord, os) : chord;
  const parts: KbdPart[] = [];
  for (const modifier of MODIFIER_ORDER) {
    if (parsed[modifier]) parts.push({ kind: 'modifier', modifier });
  }
  parts.push(keyPart(parsed.key));
  return { style: isApplePlatform(os) ? 'apple' : 'standard', parts };
}

const ARIA_MODIFIERS: Readonly<Record<Modifier, string>> = {
  ctrl: 'Control',
  alt: 'Alt',
  shift: 'Shift',
  meta: 'Meta',
};

function ariaKey(key: string): string {
  if (key === ' ') return 'Space';
  if (key === '+') return 'Plus';
  return key.length === 1 ? key.toUpperCase() : key;
}

/** `aria-keyshortcuts` value (space-separated alternatives, e.g. 'Meta+Shift+O'). */
export function toAriaKeyShortcuts(chords: readonly (string | ParsedChord)[], os: OsName): string {
  return chords
    .map((chord) => {
      const parsed = typeof chord === 'string' ? parseChord(chord, os) : chord;
      const tokens = MODIFIER_ORDER.filter((modifier) => parsed[modifier]).map((modifier) => ARIA_MODIFIERS[modifier]);
      tokens.push(ariaKey(parsed.key));
      return tokens.join('+');
    })
    .join(' ');
}

// ---------------------------------------------------------------------------------------------------
// Registry
// ---------------------------------------------------------------------------------------------------

type ChordList = string | readonly string[];

/** Chords per runtime; `default` applies where no target-specific entry exists. */
export interface ShortcutBindings {
  readonly default?: ChordList;
  readonly web?: ChordList;
  readonly tauri?: ChordList;
}

export interface ShortcutContext {
  readonly id: string;
  readonly event: ShortcutKeyEvent;
  readonly runtime: ShortcutTarget;
  readonly os: OsName;
}

export interface ShortcutDefinition {
  readonly id: string;
  readonly bindings: ShortcutBindings;
  /**
   * What it does, as catalog text ("New chat"): the keyboard-shortcuts help lists it under this name. Shortcuts
   * without one are not listed there (internal or contextual keys, like Escape stopping a reply).
   */
  readonly label?: string;
  /**
   * What the help shows instead of the chords: the keys of a sequence in order (`['g', 'i']` for "G then I", whose
   * second key is the entry's chord, made conditional on the first with `when`).
   */
  readonly sequence?: readonly string[];
  /** Fire even while an IME is composing. Default false. */
  readonly allowInIme?: boolean;
  /** Popup kinds that suppress this shortcut while open. Default: dialog, menu, popover. */
  readonly yieldTo?: readonly PopupKind[];
  /** Fire on auto-repeat keydowns (e.g. zoom). Default false. */
  readonly allowRepeat?: boolean;
  /**
   * Extra condition (focus location, app state). A chord may be shared only by entries that have one, plus at
   * most one entry without (the fallback, tried after them): see `register`.
   */
  readonly when?: (ctx: ShortcutContext) => boolean;
  readonly handler: (ctx: ShortcutContext) => void;
  /** preventDefault() the event when the shortcut fires. Default true. */
  readonly preventDefault?: boolean;
}

export interface ShortcutRegistryOptions {
  readonly runtime: ShortcutTarget;
  readonly os: OsName;
  /** Composition flag of the focused editor (see ime.ts); events are checked for IME state regardless. */
  readonly composition?: CompositionFlag;
  /** Which popup kinds are open. Default: a DOM heuristic (`detectOpenPopups`). */
  readonly getOpenPopups?: () => Iterable<PopupKind>;
}

export interface RegisteredShortcut {
  readonly id: string;
  /** Chords active for this runtime, as written. */
  readonly chords: readonly string[];
  /** The definition's `label`, when it has one. */
  readonly label?: string;
  /** The definition's `sequence`, when it has one (the help shows it instead of `chords`). */
  readonly sequence?: readonly string[];
}

export interface ShortcutRegistry {
  readonly runtime: ShortcutTarget;
  readonly os: OsName;
  /**
   * Adds a shortcut; returns its unregister function. Throws on a duplicate id, a malformed chord, or a chord
   * conflict: a chord already bound on this runtime by an entry without `when`, bound again by another entry
   * without `when` (the second could never fire). Entries with `when` may share a chord: they are tried first,
   * in registration order, and the one without `when` (if any) is the fallback.
   */
  register(definition: ShortcutDefinition): () => void;
  /** Dispatches one event; returns true when a shortcut fired. */
  handleKeyDown(event: ShortcutKeyEvent): boolean;
  /** Listens for keydown on `target` (bubble phase); returns the detach function. */
  attach(target: Pick<EventTarget, 'addEventListener' | 'removeEventListener'>): () => void;
  chordsFor(id: string): readonly string[];
  /** `aria-keyshortcuts` for a registered id ('' when it has no binding on this runtime). */
  ariaKeyShortcuts(id: string): string;
  /** Registered shortcuts in registration order (keyboard-help dialog). */
  list(): readonly RegisteredShortcut[];
}

interface Entry {
  readonly definition: ShortcutDefinition;
  readonly chords: readonly string[];
  readonly parsed: readonly ParsedChord[];
  readonly yieldTo: readonly PopupKind[];
}

function toList(chords: ChordList | undefined): readonly string[] {
  if (chords === undefined) return [];
  return typeof chords === 'string' ? [chords] : chords;
}

export function chordsForRuntime(bindings: ShortcutBindings, runtime: ShortcutTarget): readonly string[] {
  return toList(bindings[runtime] ?? bindings.default);
}

/**
 * Popup roles as Base UI 1.8 renders them (verified against its rendered DOM):
 *  - Dialog / AlertDialog popups: role dialog / alertdialog, no `aria-modal`, no `data-side`.
 *  - Popover popups: role dialog too, but anchored, so they carry the floating placement (`data-side`).
 *  - Toasts: role dialog / alertdialog with aria-modal="false" (non-modal notifications): not a popup.
 *  - Menus: role menu; Select popups: role listbox with `data-open`; tooltips carry no role.
 * A closed popup that stays mounted is `hidden` (or `data-closed` while its exit transition runs).
 */
const NON_MODAL = ':not([aria-modal="false"])';
const POPUP_SELECTORS: Readonly<Record<PopupKind, readonly string[]>> = {
  dialog: ['dialog[open]', `[role="dialog"]${NON_MODAL}:not([data-side])`, `[role="alertdialog"]${NON_MODAL}`],
  menu: ['[role="menu"]'],
  // `:popover-open` throws in engines without the Popover API, so each selector is queried separately.
  popover: ['[popover]:popover-open', `[role="dialog"][data-side]${NON_MODAL}`, '[role="listbox"][data-open]'],
};

function isShown(element: Element): boolean {
  return !element.hasAttribute('data-closed') && element.closest('[hidden], [inert]') === null;
}

/**
 * Heuristic: popups are unmounted (or `hidden`) while closed, so a shown element with a popup role means
 * one is open. Tuned to Base UI's markup (see POPUP_SELECTORS); the UI layer may pass an exact
 * `getOpenPopups` built from its components' open state instead.
 */
export function detectOpenPopups(root: ParentNode = document): PopupKind[] {
  const open: PopupKind[] = [];
  for (const kind of Object.keys(POPUP_SELECTORS) as PopupKind[]) {
    const found = POPUP_SELECTORS[kind].some((selector) => {
      try {
        return Array.from(root.querySelectorAll(selector)).some(isShown);
      } catch {
        return false;
      }
    });
    if (found) open.push(kind);
  }
  return open;
}

/** Two parsed chords that one keystroke matches both of (the same modifiers and key). */
export function sameChord(a: ParsedChord, b: ParsedChord): boolean {
  return a.key === b.key && a.ctrl === b.ctrl && a.alt === b.alt && a.shift === b.shift && a.meta === b.meta;
}

/** The chord of `entry` that `other` also binds, when both are unconditional (no `when`): a conflict. */
function conflictOf(entry: Entry, other: Entry): string | undefined {
  if (entry.definition.when !== undefined || other.definition.when !== undefined) return undefined;
  const at = entry.parsed.findIndex((chord) => other.parsed.some((taken) => sameChord(chord, taken)));
  return at === -1 ? undefined : entry.chords[at];
}

export function createShortcutRegistry(options: ShortcutRegistryOptions): ShortcutRegistry {
  const { runtime, os } = options;
  const apple = isApplePlatform(os);
  const getOpenPopups = options.getOpenPopups ?? (() => detectOpenPopups());
  const entries = new Map<string, Entry>();
  /** `entries` with the conditional ones first (stable): an unconditional entry is its chord's fallback. */
  let ordered: readonly Entry[] | null = null;
  const dispatchOrder = (): readonly Entry[] =>
    (ordered ??= [...entries.values()].sort(
      (a, b) => Number(a.definition.when === undefined) - Number(b.definition.when === undefined),
    ));

  const registry: ShortcutRegistry = {
    runtime,
    os,
    register(definition) {
      if (entries.has(definition.id)) throw new Error(`Shortcut "${definition.id}" is already registered`);
      const chords = chordsForRuntime(definition.bindings, runtime);
      const entry: Entry = {
        definition,
        chords,
        parsed: chords.map((chord) => parseChord(chord, os)),
        yieldTo: definition.yieldTo ?? DEFAULT_YIELD_TO,
      };
      for (const other of entries.values()) {
        const chord = conflictOf(entry, other);
        if (chord !== undefined) {
          throw new Error(
            `Shortcut "${definition.id}": "${chord}" is already bound to "${other.definition.id}" on ${runtime}` +
              ' (give one of them a `when`, or pick another chord)',
          );
        }
      }
      entries.set(definition.id, entry);
      ordered = null;
      return () => {
        if (entries.get(definition.id) !== entry) return;
        entries.delete(definition.id);
        ordered = null;
      };
    },

    handleKeyDown(event) {
      if (event.type !== 'keydown' || event.defaultPrevented) return false;
      if (!apple && event.getModifierState?.('AltGraph') === true) return false;
      // Computed lazily: most keystrokes match no chord at all.
      let composing: boolean | undefined;
      let openPopups: ReadonlySet<PopupKind> | undefined;
      for (const entry of dispatchOrder()) {
        if (!entry.parsed.some((chord) => matchesChord(chord, event))) continue;
        const { definition } = entry;
        if (event.repeat && definition.allowRepeat !== true) continue;
        composing ??= isImeComposing(event, options.composition);
        if (composing && definition.allowInIme !== true) continue;
        if (entry.yieldTo.length > 0) {
          openPopups ??= new Set(getOpenPopups());
          const popups = openPopups;
          if (entry.yieldTo.some((kind) => popups.has(kind))) continue;
        }
        const ctx: ShortcutContext = { id: definition.id, event, runtime, os };
        if (definition.when && !definition.when(ctx)) continue;
        if (definition.preventDefault !== false) event.preventDefault();
        definition.handler(ctx);
        return true;
      }
      return false;
    },

    attach(target) {
      const listener = (event: Event): void => {
        registry.handleKeyDown(event as KeyboardEvent);
      };
      target.addEventListener('keydown', listener);
      return () => {
        target.removeEventListener('keydown', listener);
      };
    },

    chordsFor(id) {
      return entries.get(id)?.chords ?? [];
    },

    ariaKeyShortcuts(id) {
      const entry = entries.get(id);
      return entry ? toAriaKeyShortcuts(entry.parsed, os) : '';
    },

    list() {
      return Array.from(entries.values(), ({ definition, chords }) => ({
        id: definition.id,
        chords,
        ...(definition.label === undefined ? {} : { label: definition.label }),
        ...(definition.sequence === undefined ? {} : { sequence: definition.sequence }),
      }));
    },
  };
  return registry;
}
