/**
 * CaptchaSlot — a group named by `label`: the element the vendor's widget mounts into (`widget.mount`, once per
 * widget, removed on unmount), the vendor's note under it, and an error. The library never loads a vendor script:
 * the app's CaptchaProvider does (src/app/security/captcha), within the CSP the app allows.
 */
import { useEffect, useId, useRef } from 'react';
import type { CaptchaSlotProps } from '../../types.ts';
import { Text } from '../../Text/Text.tsx';
import styles from './CaptchaSlot.module.css';

export function CaptchaSlot({ label, widget, description, error }: CaptchaSlotProps) {
  const id = useId();
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const element = host.current;
    if (element === null) return undefined;
    return widget.mount(element);
  }, [widget]);
  const described = [description === undefined ? null : `${id}-note`, error === undefined ? null : `${id}-error`]
    .filter((part) => part !== null)
    .join(' ');
  return (
    <div
      className={styles['captcha-slot']}
      data-ui="captcha-slot"
      role="group"
      aria-label={label}
      {...(described === '' ? {} : { 'aria-describedby': described })}
    >
      <div ref={host} className={styles['widget']} />
      {description === undefined ? null : (
        <Text as="span" size="xs" tone="muted" id={`${id}-note`}>
          {description}
        </Text>
      )}
      {error === undefined ? null : (
        <Text as="span" size="sm" tone="danger" id={`${id}-error`}>
          {error}
        </Text>
      )}
    </div>
  );
}
