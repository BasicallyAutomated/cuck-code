/**
 * PushToTalkButton — hold to talk (props and when to use it: ../../types.ts). One Pressable (the primary palette,
 * round and large): pointer down starts (with pointer capture, so a slide off the button does not end it), pointer
 * up ends, a lost pointer ends it as cancelled; Space or Enter held while it has focus does the same (key repeats
 * are ignored). `aria-pressed` follows `active`, and the name swaps to `activeLabel` while held. While held, a ring
 * around it grows with `level` (per animation frame; still under reduced motion).
 */
import { useEffect, useRef, type KeyboardEvent } from 'react';
import { Icon } from '../../Icon/Icon.tsx';
import { Pressable } from '../../primitives/Pressable.tsx';
import type { PushToTalkButtonProps } from '../../types.ts';
import styles from './PushToTalkButton.module.css';
import { prefersReducedMotion } from '../../lib/motion.ts';

const HOLD_KEYS: ReadonlySet<string> = new Set([' ', 'Enter']);

export function PushToTalkButton({
  label,
  activeLabel,
  active,
  onPressStart,
  onPressEnd,
  disabled = false,
  level,
}: PushToTalkButtonProps) {
  const ring = useRef<HTMLSpanElement>(null);
  const held = useRef(false);

  useEffect(() => {
    const element = ring.current;
    if (element === null || !active || level === undefined) return undefined;
    if (prefersReducedMotion()) return undefined;
    let frame = 0;
    const tick = (): void => {
      element.style.setProperty('--_level', Math.min(1, Math.max(0, level())).toFixed(3));
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(frame);
      element.style.removeProperty('--_level');
    };
  }, [active, level]);

  const start = (): void => {
    if (held.current || disabled) return;
    held.current = true;
    onPressStart();
  };
  const end = (cancelled: boolean): void => {
    if (!held.current) return;
    held.current = false;
    onPressEnd(cancelled);
  };

  return (
    <span className={styles['wrap']} data-active={active ? 'true' : undefined}>
      <span ref={ring} className={styles['ring']} aria-hidden="true" />
      <Pressable
        appearance="primary"
        className={styles['button']}
        data-ui="push-to-talk"
        aria-pressed={active}
        aria-label={active ? (activeLabel ?? label) : label}
        disabled={disabled}
        onPointerDown={(event) => {
          if (event.button !== 0) return;
          event.currentTarget.setPointerCapture(event.pointerId);
          start();
        }}
        onPointerUp={() => {
          end(false);
        }}
        onPointerCancel={() => {
          end(true);
        }}
        onLostPointerCapture={() => {
          end(false);
        }}
        onKeyDown={(event: KeyboardEvent<HTMLButtonElement>) => {
          if (!HOLD_KEYS.has(event.key)) return;
          event.preventDefault();
          if (!event.repeat) start();
        }}
        onKeyUp={(event: KeyboardEvent<HTMLButtonElement>) => {
          if (!HOLD_KEYS.has(event.key)) return;
          event.preventDefault();
          end(false);
        }}
        onBlur={() => {
          end(true);
        }}
        onContextMenu={(event) => {
          // A long press on touch screens opens no menu.
          event.preventDefault();
        }}
      >
        <Icon name="mic" size="lg" />
      </Pressable>
    </span>
  );
}
