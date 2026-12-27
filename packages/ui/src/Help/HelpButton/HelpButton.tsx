/**
 * HelpButton — the "?" that opens help (props and when to use it: ../../types.ts): an IconButton with the help glyph
 * and, while there is news, an UnreadDot on its corner whose words become the button's description.
 */
import { useId } from 'react';
import type { HelpButtonProps } from '../../types.ts';
import { IconButton } from '../../IconButton/IconButton.tsx';
import { UnreadDot } from '../../UnreadDot/UnreadDot.tsx';
import styles from './HelpButton.module.css';

export function HelpButton({ label, unread, size = 'md', 'aria-describedby': describedBy, ...rest }: HelpButtonProps) {
  const descriptionId = useId();
  const description = [describedBy, unread === undefined ? undefined : descriptionId].filter(Boolean).join(' ');
  return (
    <span className={styles['help-button']} data-ui="help-button">
      <IconButton
        {...rest}
        icon="help"
        label={label}
        size={size}
        {...(description === '' ? {} : { 'aria-describedby': description })}
      />
      {unread === undefined ? null : (
        <>
          <UnreadDot label={null} placement="corner" />
          {/* `hidden` keeps it out of the button's name; aria-describedby still reads a directly referenced node. */}
          <span id={descriptionId} hidden>
            {unread}
          </span>
        </>
      )}
    </span>
  );
}
