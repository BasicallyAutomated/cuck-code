/** PersonCell — a small avatar, a name and an optional second line (PersonCellProps). */
import type { CopyText } from '../../strings/copy-text.ts';
import type { PersonCellProps } from '../../types.ts';
import { Avatar } from '../../Avatar/Avatar.tsx';
import styles from './PersonCell.module.css';

export function PersonCell({ name, secondary, avatar, presence }: PersonCellProps) {
  return (
    <span className={styles['person-cell']} data-ui="person-cell">
      <Avatar
        label={name as CopyText}
        size="sm"
        {...(avatar.initials === undefined ? {} : { initials: avatar.initials })}
        {...(avatar.icon === undefined ? {} : { icon: avatar.icon })}
        {...(avatar.src === undefined ? {} : { src: avatar.src })}
        {...(presence === undefined ? {} : { presence })}
      />
      <span className={styles['text']}>
        <span className={styles['name']}>{name}</span>
        {secondary === undefined ? null : <span className={styles['secondary']}>{secondary}</span>}
      </span>
    </span>
  );
}
