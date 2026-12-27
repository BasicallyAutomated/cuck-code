/**
 * AvatarButton — a round control showing an Avatar (the signed-in user in a title bar). The button carries the name
 * (what it opens); the picture inside is decorative. Ghost palette: the hover/pressed wash shows as a halo around the
 * picture, and the touch target stays the library minimum whatever the avatar size. `unread` puts an UnreadDot on its
 * corner and describes it to assistive technology.
 */
import { useId } from 'react';
import type { AvatarButtonProps } from '../types.ts';
import { Avatar } from '../Avatar/Avatar.tsx';
import { Pressable } from '../primitives/Pressable.tsx';
import { UnreadDot } from '../UnreadDot/UnreadDot.tsx';
import styles from './AvatarButton.module.css';

export function AvatarButton({
  label,
  avatar,
  size = 'sm',
  unread,
  ref,
  'aria-describedby': describedBy,
  ...rest
}: AvatarButtonProps) {
  const descriptionId = useId();
  const description = [describedBy, unread === undefined ? undefined : descriptionId].filter(Boolean).join(' ');
  return (
    <Pressable
      {...rest}
      ref={ref}
      appearance="ghost"
      aria-label={label}
      {...(description === '' ? {} : { 'aria-describedby': description })}
      data-ui="avatar-button"
      className={styles['button']}
    >
      <span aria-hidden="true" className={styles['media']}>
        <Avatar {...avatar} label={label} size={size} />
      </span>
      {unread === undefined ? null : (
        <>
          <UnreadDot label={null} placement="corner" />
          {/* `hidden` keeps it out of the button's name; aria-describedby still reads a directly referenced node. */}
          <span id={descriptionId} hidden>
            {unread}
          </span>
        </>
      )}
    </Pressable>
  );
}
