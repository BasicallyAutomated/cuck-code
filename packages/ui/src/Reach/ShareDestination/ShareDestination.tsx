/**
 * ShareDestination — one place a share can go (ShareDestinationProps): an `item` Pressable over the whole row with an
 * IconTile, the title and a line on what happens; a Spinner at the end while it is being opened.
 */
import { useId } from 'react';
import type { ShareDestinationProps } from '../../types.ts';
import { IconTile } from '../../IconTile/IconTile.tsx';
import { Pressable } from '../../primitives/Pressable.tsx';
import { Spinner } from '../../Spinner/Spinner.tsx';
import styles from './ShareDestination.module.css';

export function ShareDestination({
  icon,
  title,
  description,
  onSelect,
  pending = false,
  disabled = false,
}: ShareDestinationProps) {
  const id = useId();
  const titleId = `${id}-title`;
  const descriptionId = `${id}-description`;
  return (
    <span className={styles['frame']} data-ui="share-destination">
      <Pressable
        appearance="item"
        data-ui="pressable"
        className={styles['share-destination']}
        onClick={onSelect}
        disabled={disabled || pending}
        focusableWhenDisabled={pending}
        aria-busy={pending || undefined}
        aria-labelledby={titleId}
        {...(description === undefined ? {} : { 'aria-describedby': descriptionId })}
      >
        <IconTile icon={icon} size="sm" />
        <span className={styles['text']}>
          <span id={titleId} className={styles['title']}>
            {title}
          </span>
          {description === undefined ? null : (
            <span id={descriptionId} className={styles['description']}>
              {description}
            </span>
          )}
        </span>
        {pending ? (
          <span className={styles['end']}>
            <Spinner size="sm" />
          </span>
        ) : null}
      </Pressable>
    </span>
  );
}
