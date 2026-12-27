/**
 * IME composition guard. Keys pressed while an input method is composing (CJK, some Indic and
 * transliteration layouts, dictation, mobile autocorrect) belong to the IME: Enter commits a candidate
 * and Escape cancels it. Acting on them as Send / Stop loses the user's text or their stream.
 *
 * No single signal is reliable across engines:
 *  - `isComposing` — standard, but WebKit (Safari, WKWebView, WebKitGTK) dispatches the committing
 *    keydown AFTER `compositionend` with `isComposing === false` (WebKit bug 165004/311717; its fix was
 *    reverted in 2026).
 *  - `keyCode === 229` — the legacy "IME is processing this key" marker; the one check that catches the
 *    WebKit ordering, and still emitted by every engine.
 *  - a composition flag maintained from compositionstart/compositionend — covers engines and IMEs that
 *    report neither of the above on some keys.
 */

/**
 * Structural view of the fields read. A DOM KeyboardEvent satisfies it, and so does React's synthetic
 * KeyboardEvent, which has no `isComposing` of its own: it is read from `nativeEvent` instead.
 */
export interface ImeKeyEventLike {
  readonly isComposing?: boolean;
  readonly keyCode?: number;
  readonly nativeEvent?: { readonly isComposing?: boolean };
}

/** Ref-shaped flag (a React `useRef<boolean>` works as-is). */
export interface CompositionFlag {
  readonly current: boolean;
}

/** IME keyCode the UI Events spec assigns to keys the IME is handling. */
const IME_PROCESS_KEY_CODE = 229;

export function isImeComposing(event: ImeKeyEventLike, compositionRef?: CompositionFlag): boolean {
  return (
    event.isComposing === true ||
    event.nativeEvent?.isComposing === true ||
    event.keyCode === IME_PROCESS_KEY_CODE ||
    compositionRef?.current === true
  );
}

export interface CompositionTracker {
  readonly ref: CompositionFlag;
  readonly onCompositionStart: () => void;
  readonly onCompositionEnd: () => void;
  /** Cancels a pending deferred clear (call on unmount). */
  dispose(): void;
}

/**
 * Maintains a composition flag from composition events. The flag is cleared one macrotask after
 * `compositionend`, so the WebKit-ordered committing keydown that follows it still sees `true`.
 */
export function createCompositionTracker(): CompositionTracker {
  const ref = { current: false };
  let clearTimer: ReturnType<typeof setTimeout> | undefined;
  const cancelClear = (): void => {
    if (clearTimer !== undefined) clearTimeout(clearTimer);
    clearTimer = undefined;
  };
  return {
    ref,
    onCompositionStart: () => {
      cancelClear();
      ref.current = true;
    },
    onCompositionEnd: () => {
      cancelClear();
      clearTimer = setTimeout(() => {
        clearTimer = undefined;
        ref.current = false;
      }, 0);
    },
    dispose: () => {
      cancelClear();
      ref.current = false;
    },
  };
}
