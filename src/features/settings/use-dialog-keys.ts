/**
 * The settings dialog's own keys, listened to on the dialog around its body (not through a JSX handler: a container
 * listening is not a control): Ctrl+F (⌘F) and / go to the search; on a phone's group page Escape goes back to the groups
 * list instead of closing (it is caught on the way down, before the dialog's own Escape). And the pane beside the
 * navigation goes back to its top when another group opens.
 */
import { useCallback, useLayoutEffect, useRef, type RefCallback, type RefObject } from 'react';

const isEditable = (target: EventTarget | null): boolean =>
  target instanceof HTMLElement && (target.isContentEditable || /^(input|textarea|select)$/i.test(target.tagName));

export interface DialogKeys {
  /** Where Ctrl+F and / go (null: nowhere on this page). */
  readonly search: RefObject<HTMLInputElement | null>;
  /** Escape goes one page back instead of closing (a phone's group page). */
  readonly escapeBack: (() => void) | null;
}

/** A callback ref for the dialog's body element (it changes when a phone turns: the listener follows it). */
export function useDialogKeys<E extends HTMLElement>(keys: DialogKeys): RefCallback<E> {
  const latest = useRef(keys);
  useLayoutEffect(() => {
    latest.current = keys;
  });
  return useCallback((element: E | null) => {
    if (element === null) return undefined;
    const onKey = (event: KeyboardEvent): void => {
      const { search, escapeBack } = latest.current;
      if (event.key === 'Escape' && escapeBack !== null) {
        event.preventDefault();
        event.stopPropagation();
        escapeBack();
        return;
      }
      const find =
        (event.key.toLowerCase() === 'f' && (event.ctrlKey || event.metaKey) && !event.altKey) ||
        (event.key === '/' && !event.ctrlKey && !event.metaKey && !isEditable(event.target));
      if (find && search.current !== null) {
        event.preventDefault();
        search.current.focus();
      }
    };
    // The whole dialog listens (focus may sit on the dialog itself, after a click on its text).
    const target = element.closest<HTMLElement>('[role="dialog"]') ?? element;
    target.addEventListener('keydown', onKey, { capture: true });
    return () => {
      target.removeEventListener('keydown', onKey, { capture: true });
    };
  }, []);
}

/** Puts a scroll container back at its top when `key` (the group it shows) changes. */
export function useScrollTopOn<E extends HTMLElement>(key: string): RefObject<E | null> {
  const ref = useRef<E>(null);
  useLayoutEffect(() => {
    if (ref.current !== null) ref.current.scrollTop = 0;
  }, [key]);
  return ref;
}
