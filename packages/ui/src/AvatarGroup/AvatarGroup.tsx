/**
 * AvatarGroup — up to `max` avatars overlapping along the inline axis, each cut out of the one before it by a
 * page-coloured ring, then a "+N" disc for the rest. Assistive technology meets ONE image named by the people it
 * shows, in the catalog locale's list style ("Ada, Grace and 3 others"), so a screen reader hears who is there once,
 * not a run of images; the drawn avatars and "+N" are decorative.
 */
import { t } from '../adapters/strings.ts';
import type { CopyText } from '../strings/copy-text.ts';
import { LOCALE } from '../strings/locale.ts';
import type { AvatarGroupProps } from '../types.ts';
import { Avatar } from '../Avatar/Avatar.tsx';
import { cx } from '../lib/cx.ts';
import { formatCount, pluralForm } from '../lib/count.ts';
import styles from './AvatarGroup.module.css';

const listFormat = new Intl.ListFormat(LOCALE, { style: 'long', type: 'conjunction' });

function others(count: number): CopyText {
  return pluralForm(count) === 'one'
    ? t('ui.avatarGroup.more.one', { count: formatCount(count) })
    : t('ui.avatarGroup.more.other', { count: formatCount(count) });
}

export function AvatarGroup({ people, max = 4, size = 'md', label }: AvatarGroupProps) {
  // "+N" stands in for at least two people: a "+1" disc would take the room the last avatar needs anyway.
  const limit = Math.max(1, Math.floor(max));
  const shown = people.length > limit + 1 ? people.slice(0, limit) : people;
  const hiddenCount = people.length - shown.length;
  const names: string[] = shown.map((person) => person.label);
  if (hiddenCount > 0) names.push(others(hiddenCount));
  // A locale-formatted list of catalog names: catalog text in, catalog text out.
  const list = listFormat.format(names) as CopyText;
  const name = label === undefined ? list : t('ui.avatarGroup.named', { label, people: list });
  return (
    <span role="img" aria-label={name} className={cx(styles['group'], styles[size])} data-ui="avatar-group">
      {shown.map((person) => (
        <span key={person.id} className={styles['item']} aria-hidden="true">
          <Avatar {...person} size={size} />
        </span>
      ))}
      {hiddenCount > 0 ? (
        <span className={styles['item']} aria-hidden="true">
          <span className={styles['more']}>{t('ui.avatarGroup.overflow', { count: formatCount(hiddenCount) })}</span>
        </span>
      ) : null}
    </span>
  );
}
