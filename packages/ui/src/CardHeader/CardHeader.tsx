/**
 * CardHeader — the head of a card or panel about one thing (props and when to use it: ../types.ts): an IconTile (or
 * an Avatar: who does it),
 * then a text column (the eyebrow; the title row — the title, a heading unless `headingLevel` is null, and the
 * badges, which wrap under it when the card is narrow —; the subtitle; the status word), then the trailing slot.
 * With `onOpen` the title inside the heading is a button (the heading keeps its level in the outline), described by
 * `openLabel` ("Open details").
 */
import { useId } from 'react';
import type { CardHeaderProps } from '../types.ts';
import { Avatar } from '../Avatar/Avatar.tsx';
import { Heading } from '../Heading/Heading.tsx';
import { IconTile } from '../IconTile/IconTile.tsx';
import { avatarFields } from '../lib/avatar-fields.ts';
import { cx } from '../lib/cx.ts';
import { Pressable } from '../primitives/Pressable.tsx';
import hidden from '../primitives/visually-hidden.module.css';
import { StatusIndicator } from '../StatusIndicator/StatusIndicator.tsx';
import styles from './CardHeader.module.css';

/** The Heading size for each header size. */
const HEADING_SIZE = { sm: 'md', md: 'lg', lg: 'xl' } as const;

export function CardHeader({
  title,
  titleId,
  headingLevel = 3,
  size = 'md',
  icon,
  avatar,
  eyebrow,
  badges,
  subtitle,
  status,
  onOpen,
  openLabel,
  trailing,
}: CardHeaderProps) {
  const hintId = useId();
  const content =
    onOpen === undefined ? (
      title
    ) : (
      <Pressable
        appearance="bare"
        data-ui="pressable"
        className={styles['open']}
        onClick={onOpen}
        {...(openLabel === undefined ? {} : { 'aria-describedby': hintId })}
      >
        {title}
      </Pressable>
    );
  return (
    <div className={styles['card-header']} data-ui="card-header">
      {avatar === undefined ? null : <Avatar label={avatar.label} size="md" tone="accent" {...avatarFields(avatar)} />}
      {icon === undefined || avatar !== undefined ? null : <IconTile icon={icon} />}
      <div className={styles['text']}>
        {eyebrow === undefined ? null : <div className={styles['eyebrow']}>{eyebrow}</div>}
        <div className={styles['row']}>
          {headingLevel === null ? (
            <span className={cx(styles['title'], styles[size])} {...(titleId === undefined ? {} : { id: titleId })}>
              {content}
            </span>
          ) : (
            <Heading level={headingLevel} size={HEADING_SIZE[size]} {...(titleId === undefined ? {} : { id: titleId })}>
              {content}
            </Heading>
          )}
          {badges === undefined ? null : <div className={styles['badges']}>{badges}</div>}
        </div>
        {openLabel === undefined || onOpen === undefined ? null : (
          <span id={hintId} className={hidden['visually-hidden']}>
            {openLabel}
          </span>
        )}
        {subtitle === undefined ? null : <div className={styles['subtitle']}>{subtitle}</div>}
        {status === undefined ? null : <StatusIndicator tone={status.tone}>{status.label}</StatusIndicator>}
      </div>
      {trailing === undefined ? null : <div className={styles['trailing']}>{trailing}</div>}
    </div>
  );
}
