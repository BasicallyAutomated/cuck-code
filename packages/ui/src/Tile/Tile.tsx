/**
 * Tile — one dashboard widget: a raised, softly elevated panel (or a tinted one, by `tone`) with its title (a
 * section heading), an optional icon, description and action, then the content. A chart inside is named by the title (its data table's caption), and
 * `size` sets how much of a DashboardGrid row it takes.
 */
import { useId } from 'react';
import type { IconName, TileProps, Tone } from '../types.ts';
import { cx } from '../lib/cx.ts';
import { Heading } from '../Heading/Heading.tsx';
import { Icon } from '../Icon/Icon.tsx';
import { TileTitleContext } from '../Chart/tile-context.ts';
import styles from './Tile.module.css';

const TONE_ICON: Readonly<Record<Tone, IconName | undefined>> = {
  neutral: undefined,
  accent: 'info',
  success: 'success',
  warning: 'warning',
  danger: 'error',
};

export function Tile({
  title,
  description,
  children,
  size = 'md',
  headingLevel = 2,
  action,
  tone = 'neutral',
  icon,
}: TileProps) {
  const titleId = useId();
  const descriptionId = useId();
  const glyph = icon ?? TONE_ICON[tone];
  return (
    <section
      className={cx(styles['tile'], styles[size], styles[`tone-${tone}`])}
      aria-labelledby={titleId}
      {...(description === undefined ? {} : { 'aria-describedby': descriptionId })}
      data-ui="tile"
    >
      <div className={styles['header']}>
        {glyph === undefined ? null : (
          <span className={styles['icon']}>
            <Icon name={glyph} />
          </span>
        )}
        <div className={styles['titles']}>
          <Heading level={headingLevel} size="sm" weight="semibold" id={titleId}>
            {title}
          </Heading>
          {description === undefined ? null : (
            <p id={descriptionId} className={styles['description']}>
              {description}
            </p>
          )}
        </div>
        {action === undefined ? null : <div className={styles['action']}>{action}</div>}
      </div>
      <TileTitleContext value={titleId}>
        <div className={styles['body']}>{children}</div>
      </TileTitleContext>
    </section>
  );
}
