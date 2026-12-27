/**
 * CallerIdentity — who a call is with (props and when to use it: ../../types.ts): one Avatar, or an AvatarGroup for
 * several people, the title (data) as strong text and the `detail` slot under it.
 */
import { t } from '../../adapters/strings.ts';
import { Avatar } from '../../Avatar/Avatar.tsx';
import { AvatarGroup } from '../../AvatarGroup/AvatarGroup.tsx';
import { cx } from '../../lib/cx.ts';
import type { CallerIdentityProps } from '../../types.ts';
import styles from './CallerIdentity.module.css';

export function CallerIdentity({ title, people, detail, size = 'md' }: CallerIdentityProps) {
  const [first] = people;
  return (
    <div className={cx(styles['identity'], styles[size])} data-ui="caller-identity">
      {people.length > 1 ? (
        <AvatarGroup
          label={t('ui.call.participants')}
          people={people.map((person) => ({
            id: person.id,
            label: t('ui.call.person', { name: person.name }),
            ...(person.avatar ?? {}),
          }))}
          size={size === 'lg' ? 'lg' : 'md'}
        />
      ) : first === undefined ? null : (
        <Avatar
          label={t('ui.call.person', { name: first.name })}
          size={size === 'lg' ? 'lg' : 'md'}
          {...(first.avatar ?? {})}
        />
      )}
      <div className={styles['text']}>
        <span className={styles['title']}>{title}</span>
        {detail === undefined ? null : <span className={styles['detail']}>{detail}</span>}
      </div>
    </div>
  );
}
