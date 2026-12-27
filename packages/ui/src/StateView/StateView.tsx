/**
 * StateView — the one way a fetchable section renders its four states: loading (aria-busy region with a
 * skeleton, or the caller's placeholder), error (ErrorState with retry), empty (EmptyState, decided by
 * `isEmpty`) and success (`children(data)`). The region keeps its accessible name in every state, so
 * screen readers hear which section is busy, failed or empty. Page headings stay outside StateView.
 * Focus never falls to <body> when a state swap removes the focused control (Retry, a loaded row).
 */
import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react';
import { t } from '../adapters/strings.ts';
import type { StateViewProps } from '../types.ts';
import { EmptyState } from '../EmptyState/EmptyState.tsx';
import { ErrorState } from '../ErrorState/ErrorState.tsx';
import { cx } from '../lib/cx.ts';
import pressable from '../primitives/pressable.module.css';
import { Skeleton } from '../Skeleton/Skeleton.tsx';
import { Spinner } from '../Spinner/Spinner.tsx';
import styles from './StateView.module.css';

/** True when keyboard focus has nowhere meaningful to be: on <body>, or on a node removed from the DOM. */
function focusLost(): boolean {
  const active = document.activeElement;
  return active === null || active === document.body || !active.isConnected;
}

/**
 * Remembers whether focus was last inside the region. Removing the focused control fires no reliable blur
 * (and a focusout without a related target when it does), so "focus went nowhere" keeps the memory — unless
 * the element that lost focus is still in the document afterwards: then the user dismissed focus (a click
 * on a blank area), and a later background state change must not pull focus back.
 */
function useFocusWithinMemory(region: RefObject<HTMLDivElement | null>): RefObject<boolean> {
  const hadFocus = useRef(false);
  useEffect(() => {
    const element = region.current;
    if (!element) return;
    const onFocusIn = (): void => {
      hadFocus.current = true;
    };
    const onFocusOut = (event: FocusEvent): void => {
      const next = event.relatedTarget;
      if (next instanceof Node) {
        hadFocus.current = element.contains(next);
        return;
      }
      const left = event.target;
      // After the current task: a state swap removes the node in the same commit, before this runs.
      queueMicrotask(() => {
        if (left instanceof Node && left.isConnected) hadFocus.current = false;
      });
    };
    element.addEventListener('focusin', onFocusIn);
    element.addEventListener('focusout', onFocusOut);
    return () => {
      element.removeEventListener('focusin', onFocusIn);
      element.removeEventListener('focusout', onFocusOut);
    };
  }, [region]);
  return hadFocus;
}

export function StateView<T>({
  state,
  label,
  children,
  isEmpty,
  empty,
  loading,
  errorTitle,
  fill = false,
}: StateViewProps<T>) {
  const busy = state.status === 'loading';
  const region = useRef<HTMLDivElement>(null);
  const hadFocus = useFocusWithinMemory(region);

  // A state swap replaces the control under the user's focus (Retry → loading placeholder → error or
  // content) and would drop focus to <body>. Keep it in the section: on the error's Retry when the error
  // UI is back, otherwise on the named region itself (busy while loading, so screen readers hear which
  // section is working).
  useLayoutEffect(() => {
    const element = region.current;
    if (!element || !hadFocus.current) return;
    const lost = focusLost();
    if (!lost && document.activeElement !== element) return;
    const control = state.status === 'error' ? element.querySelector<HTMLElement>('button') : null;
    if (control !== null) control.focus();
    else if (lost) element.focus({ preventScroll: true });
  }, [state.status, hadFocus]);

  let body;
  switch (state.status) {
    case 'loading':
      body = loading ?? (
        <div className={styles['loading']}>
          <Spinner label={t('states.loadingSection', { section: label })} />
          <Skeleton lines={3} />
        </div>
      );
      break;
    case 'error':
      body = (
        <ErrorState
          error={state.error}
          {...(state.retry === undefined ? {} : { onRetry: state.retry })}
          {...(errorTitle === undefined ? {} : { title: errorTitle })}
        />
      );
      break;
    case 'success':
      body =
        isEmpty?.(state.data) === true ? (
          <EmptyState {...(empty ?? { title: t('states.empty') })} />
        ) : (
          children(state.data)
        );
      break;
  }
  return (
    <div
      ref={region}
      role="region"
      aria-label={label}
      aria-busy={busy}
      // Programmatic focus target only (see the layout effect above): never a tab stop of its own.
      tabIndex={-1}
      data-state={stateName(state, isEmpty)}
      className={cx(styles['view'], fill && styles['fill'], pressable['focus-ring-inset'])}
    >
      {body}
    </div>
  );
}

function stateName<T>(state: StateViewProps<T>['state'], isEmpty: StateViewProps<T>['isEmpty']): string {
  if (state.status !== 'success') return state.status;
  return isEmpty?.(state.data) === true ? 'empty' : 'success';
}
