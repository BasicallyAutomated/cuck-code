/**
 * useShortcutSet — binds a page's set of single-key shortcuts and key sequences (Gmail's j/k/e/#, `g i`) to the app's
 * shortcut registry while the page is on screen, so they yield to popups and IME composition like every shortcut and
 * are listed in the keyboard help ("?"; a sequence as "G then I").
 *
 *  - A shortcut with one key fires on that chord (`Shift+I`, `#`, `/`), never while the user is typing in a field.
 *  - A sequence (`['g', 'i']`) arms its first key, which waits SEQUENCE_MS for the second; the second key's entry is
 *    conditional on the armed prefix, so `s` alone and `g s` can both exist.
 *  - Only shortcuts with a handler are bound (absent handler: absent shortcut, so capability switches fold); the
 *    handlers are read through a ref, so passing new functions each render never re-registers.
 * Registry entries of a set (`mailShortcuts()` in packages/ui/src is one) come with their words from the catalog.
 */
import { useEffect, useLayoutEffect, useRef } from 'react';
import { useShortcutRegistry } from './shortcuts.ts';

/** One shortcut of a set: an id, its keys (one chord, or a sequence of chords) and its words for the help. */
export interface ShortcutSetEntry<Id extends string = string> {
  readonly id: Id;
  readonly keys: readonly string[];
  readonly label: string;
}

export interface ShortcutSetOptions {
  /** Bound only while true (the page is on screen, its setting is on). */
  readonly enabled: boolean;
  /** Prefix of the registry ids (`mail.`), unique per set. */
  readonly idPrefix: string;
}

/** How long a sequence's first key waits for the second (ms). */
export const SEQUENCE_MS = 1500;

/** Typing in a field (or an editor): single keys belong to the text there. */
export function isTyping(target: Element | null = document.activeElement): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  if (tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (tag === 'INPUT') {
    const type = (target as HTMLInputElement).type;
    return !['checkbox', 'radio', 'button', 'submit', 'reset', 'range', 'color', 'file'].includes(type);
  }
  const role = target.getAttribute('role');
  return role === 'textbox' || role === 'combobox' || role === 'searchbox';
}

export function useShortcutSet<Id extends string>(
  entries: readonly ShortcutSetEntry<Id>[],
  handlers: Readonly<Partial<Record<Id, () => void>>>,
  { enabled, idPrefix }: ShortcutSetOptions,
): void {
  const registry = useShortcutRegistry();
  const latest = useRef(handlers);
  const list = useRef(entries);
  useLayoutEffect(() => {
    latest.current = handlers;
    list.current = entries;
  });
  /** The set's keys and words: a new array with the same shortcuts never re-registers. */
  const shape = entries.map((entry) => `${entry.id}=${entry.keys.join(' ')}=${entry.label}`).join('|');
  /** Which ids have a handler: the set re-registers only when that changes. */
  const bound = entries
    .filter((entry) => handlers[entry.id] !== undefined)
    .map((entry) => entry.id)
    .join(' ');

  useEffect(() => {
    if (!enabled) return undefined;
    const active = new Set(bound.split(' ').filter((id) => id !== ''));
    let armed: string | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const disarm = (): void => {
      armed = null;
      if (timer !== undefined) clearTimeout(timer);
      timer = undefined;
    };
    const run = (id: Id) => (): void => {
      disarm();
      latest.current[id]?.();
    };
    const offs: (() => void)[] = [];
    const prefixes = new Set<string>();
    for (const entry of list.current) {
      if (!active.has(entry.id)) continue;
      const [first, second] = entry.keys;
      if (first === undefined) continue;
      if (second === undefined) {
        offs.push(
          registry.register({
            id: `${idPrefix}${entry.id}`,
            bindings: { default: first },
            label: entry.label,
            when: () => armed === null && !isTyping(),
            handler: run(entry.id),
          }),
        );
        continue;
      }
      if (!prefixes.has(first)) {
        prefixes.add(first);
        offs.push(
          registry.register({
            id: `${idPrefix}prefix-${first}`,
            bindings: { default: first },
            when: () => armed === null && !isTyping(),
            handler: () => {
              disarm();
              armed = first;
              timer = setTimeout(disarm, SEQUENCE_MS);
            },
          }),
        );
      }
      offs.push(
        registry.register({
          id: `${idPrefix}${entry.id}`,
          bindings: { default: second },
          label: entry.label,
          sequence: entry.keys,
          when: () => armed === first && !isTyping(),
          handler: run(entry.id),
        }),
      );
    }
    return () => {
      disarm();
      for (const off of offs) off();
    };
  }, [registry, enabled, idPrefix, bound, shape]);
}
