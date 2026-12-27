/**
 * ProfileCard — a person at a glance: a large avatar beside the name (a heading at `headingLevel`), a subtitle
 * and the presence slot; then detail rows (a decorative icon and text, as a list) and the actions slot. Content
 * only, no surface of its own: the HoverCard, Popover, Sheet or Card around it draws the panel.
 */
import type { CopyText, ProfileCardProps } from '../types.ts';
import { Avatar } from '../Avatar/Avatar.tsx';
import { Heading } from '../Heading/Heading.tsx';
import { Icon } from '../Icon/Icon.tsx';
import styles from './ProfileCard.module.css';

export function ProfileCard({ name, avatar, subtitle, presence, meta, actions, headingLevel = 3 }: ProfileCardProps) {
  return (
    <div className={styles['card']} data-ui="profile-card">
      <div className={styles['identity']}>
        {/* The person's name is data (shown as-is), and it is what names their picture. */}
        <Avatar label={name as CopyText} size="lg" {...avatar} />
        <div className={styles['names']}>
          <Heading level={headingLevel} size="lg">
            {name}
          </Heading>
          {subtitle !== undefined ? <div className={styles['subtitle']}>{subtitle}</div> : null}
          {presence !== undefined ? <div className={styles['presence']}>{presence}</div> : null}
        </div>
      </div>
      {meta !== undefined && meta.length > 0 ? (
        <ul className={styles['meta']}>
          {meta.map((row) => (
            <li key={row.id} className={styles['row']}>
              <span className={styles['row-icon']}>
                {row.icon !== undefined ? <Icon name={row.icon} size="sm" /> : null}
              </span>
              <span className={styles['row-content']}>{row.content}</span>
            </li>
          ))}
        </ul>
      ) : null}
      {actions !== undefined ? <div className={styles['actions']}>{actions}</div> : null}
    </div>
  );
}
