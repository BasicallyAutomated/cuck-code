/**
 * ItemCard — one thing as a card, composed of the card parts (props and when to use it: ../types.ts): a Card frame,
 * a CardHeader, the description, a MetaLine, a StatusLine while the status has progress, extra content, and an
 * ActionBar. `stacked` pushes the actions to the foot (cards sharing a row's height line them up); `inline` keeps
 * the header and the actions on one row that wraps. Every piece is optional except the title; nothing here is drawn
 * by the card itself.
 */
import { useId } from 'react';
import type { ItemCardProps } from '../types.ts';
import { ActionBar } from '../ActionBar/ActionBar.tsx';
import { Card } from '../Card/Card.tsx';
import { CardHeader } from '../CardHeader/CardHeader.tsx';
import { cx } from '../lib/cx.ts';
import { MetaLine } from '../MetaLine/MetaLine.tsx';
import { Stack } from '../Stack/Stack.tsx';
import { StatusLine } from '../StatusLine/StatusLine.tsx';
import { Text } from '../Text/Text.tsx';
import styles from './ItemCard.module.css';

export function ItemCard({
  title,
  titleId,
  headingLevel = 3,
  icon,
  avatar,
  eyebrow,
  badges,
  subtitle,
  status,
  description,
  meta,
  metaSeparator,
  onOpen,
  openLabel,
  trailing,
  actions,
  overflow,
  actionsLabel,
  overflowLabel,
  children,
  layout = 'stacked',
  variant = 'raised',
  label,
  labelledByTitle = false,
  busy,
  as = 'div',
}: ItemCardProps) {
  const ownTitleId = useId();
  const headingId = titleId ?? ownTitleId;
  const progress = status?.progress !== undefined;
  const hasActions = (actions !== undefined && actions.length > 0) || (overflow !== undefined && overflow.length > 0);
  const barLabel = actionsLabel;
  const hasDescription = description !== undefined && description !== '';
  // Inline, the description and the facts sit in the header's text column, so the actions keep the row's end.
  const inline = layout === 'inline';
  const facts =
    meta === undefined ? null : (
      <MetaLine items={meta} {...(metaSeparator === undefined ? {} : { separator: metaSeparator })} />
    );
  const headerSubtitle =
    inline && (hasDescription || meta !== undefined) ? (
      <Stack gap="1">
        {subtitle}
        {hasDescription ? <span>{description}</span> : null}
        {facts}
      </Stack>
    ) : (
      subtitle
    );
  return (
    <Card
      as={as}
      padding={layout === 'inline' ? '3' : '4'}
      variant={variant}
      {...(label === undefined ? {} : { label })}
      {...(labelledByTitle ? { 'aria-labelledby': headingId } : {})}
      {...(busy === undefined ? {} : { busy })}
    >
      <div className={cx(styles['item-card'], styles[layout])} data-ui="item-card">
        <div className={styles['header']}>
          <CardHeader
            title={title}
            size="sm"
            headingLevel={headingLevel}
            titleId={headingId}
            {...(icon === undefined ? {} : { icon })}
            {...(avatar === undefined ? {} : { avatar })}
            {...(eyebrow === undefined ? {} : { eyebrow })}
            {...(badges === undefined ? {} : { badges })}
            {...(headerSubtitle === undefined ? {} : { subtitle: headerSubtitle })}
            {...(status === undefined || progress ? {} : { status })}
            {...(onOpen === undefined ? {} : { onOpen })}
            {...(openLabel === undefined ? {} : { openLabel })}
            {...(trailing === undefined ? {} : { trailing })}
          />
        </div>
        {inline || !hasDescription ? null : (
          <Text as="p" size="sm" tone="muted" truncate={3}>
            {description}
          </Text>
        )}
        {inline ? null : facts}
        {status !== undefined && progress ? <StatusLine status={status} /> : null}
        {children}
        {hasActions ? (
          <div className={styles['actions']}>
            <ActionBar
              actions={actions ?? []}
              {...(barLabel === undefined ? {} : { label: barLabel })}
              {...(overflow === undefined ? {} : { overflow })}
              {...(overflowLabel === undefined ? {} : { overflowLabel })}
            />
          </div>
        ) : null}
      </div>
    </Card>
  );
}
