/**
 * ComposerAction — the composer's ONE send/stop button. It is a single persistent element: switching mode
 * swaps its icon, accessible name, tooltip and aria-keyshortcuts in place, so a keyboard user who pressed
 * Send still has focus on the same node when it becomes Stop (and back). Because screen readers do not
 * re-read the name of the focused element when it changes, the new name is announced once.
 * It stays focusable while disabled (aria-disabled) for the same reason: focus must never fall to <body>.
 * It is a round accent disc in both modes (an arrow to send, a solid square to stop); disabled it keeps its round
 * shape as a muted ring (the `composer` palette in pressable.module.css).
 *
 * Because the element persists, a pointer must not carry one gesture across the swap: the first click of a
 * double-click on Send flips the button to Stop before the second click lands, which would stop (withdraw)
 * the message just sent — and the reverse on Stop. So a pointer click is dropped when
 *  - it continues a click sequence (`detail > 1`) that began in the other mode, however slow, or
 *  - it lands within SWAP_GUARD_MS of a swap that this button's own pointer activation caused (a double-tap
 *    an engine reports as two single clicks).
 * A swap the button did not cause (a reply finishing, Send from the composer's Enter) holds nothing back, and
 * keyboard activation (`detail === 0`: Enter/Space on the focused button, `element.click()`) and the Escape
 * shortcut are always immediate.
 */
import { useLayoutEffect, useRef, type MouseEvent } from 'react';
import { toAriaKeyShortcuts } from '../lib/keyboard.ts';
import type { ComposerActionProps } from '../types.ts';
import { useAnnounce } from '../Announcer/useAnnounce.ts';
import { Icon } from '../Icon/Icon.tsx';
import { currentOs } from '../lib/os.ts';
import { useMergedRefs } from '../lib/refs.ts';
import { Pressable } from '../primitives/Pressable.tsx';
import { Tooltip } from '../Tooltip/Tooltip.tsx';
import styles from './ComposerAction.module.css';

/** How long after a pointer-caused send/stop swap a pointer click on the new mode is ignored (ms). */
const SWAP_GUARD_MS = 400;

export function ComposerAction({
  mode,
  sendLabel,
  stopLabel,
  onSend,
  onStop,
  disabled = false,
  sendShortcut,
  stopShortcut,
  ref,
}: ComposerActionProps) {
  const element = useRef<HTMLButtonElement | null>(null);
  const announce = useAnnounce();
  const label = mode === 'send' ? sendLabel : stopLabel;
  const shortcut = mode === 'send' ? sendShortcut : stopShortcut;
  const previousMode = useRef(mode);
  /** The mode the current pointer click sequence (its `detail === 1` click) started in. */
  const sequenceMode = useRef(mode);
  /** When this button last acted on a pointer click (performance.now()). */
  const pointerActedAt = useRef(Number.NEGATIVE_INFINITY);
  /** When that pointer activation swapped the mode: the rest of its gesture must not land on the new mode. */
  const pointerSwapAt = useRef(Number.NEGATIVE_INFINITY);
  const mergedRef = useMergedRefs(ref, element);

  // Layout effect: the swap is recorded during the commit, before the browser can dispatch the next click.
  useLayoutEffect(() => {
    if (previousMode.current === mode) return;
    previousMode.current = mode;
    const now = performance.now();
    if (now - pointerActedAt.current < SWAP_GUARD_MS) pointerSwapAt.current = now;
    if (element.current !== null && element.current === document.activeElement) announce(label);
  }, [mode, label, announce]);

  const activate = (event: MouseEvent<HTMLButtonElement>) => {
    const pointer = event.detail > 0;
    if (event.detail === 1) sequenceMode.current = mode;
    const now = performance.now();
    if (pointer && (sequenceMode.current !== mode || now - pointerSwapAt.current < SWAP_GUARD_MS)) return;
    if (pointer) pointerActedAt.current = now;
    if (mode === 'send') onSend();
    else onStop();
  };

  return (
    <Tooltip content={label}>
      <Pressable
        ref={mergedRef}
        appearance="composer"
        data-ui="composer-action"
        data-mode={mode}
        aria-label={label}
        aria-keyshortcuts={shortcut === undefined ? undefined : toAriaKeyShortcuts([shortcut], currentOs())}
        disabled={disabled}
        focusableWhenDisabled
        className={styles['action']}
        onClick={activate}
      >
        {/* Stop is a small solid square (ComposerAction.module.css fills it) in the same footprint as Send. */}
        <Icon name={mode === 'send' ? 'send' : 'stop'} size={mode === 'send' ? 'md' : 'sm'} />
      </Pressable>
    </Tooltip>
  );
}
