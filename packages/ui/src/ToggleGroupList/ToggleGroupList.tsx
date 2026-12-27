/**
 * ToggleGroupList — per group a heading and a list of Switches (each applies at once, with an optional line of help);
 * a group without items shows its `empty` line. Sections named by their headings.
 */
import { useId } from 'react';
import { t } from '../adapters/strings.ts';
import type { ToggleGroupListProps, ToggleGroupSpec } from '../types.ts';
import { Heading } from '../Heading/Heading.tsx';
import { Switch } from '../Switch/Switch.tsx';
import styles from './ToggleGroupList.module.css';

function Group({
  group,
  headingLevel,
  onToggle,
}: {
  readonly group: ToggleGroupSpec;
  readonly headingLevel: 3 | 4;
  readonly onToggle: ToggleGroupListProps['onToggle'];
}) {
  const headingId = useId();
  return (
    <section className={styles['group']} aria-labelledby={headingId}>
      <Heading level={headingLevel} size="xs" id={headingId}>
        {group.title}
      </Heading>
      {group.items.length === 0 ? (
        group.empty === undefined ? null : (
          <p className={styles['empty']}>{group.empty}</p>
        )
      ) : (
        <ul className={styles['items']}>
          {group.items.map((item) => (
            <li key={item.id} className={styles['item']}>
              <Switch
                label={t('ui.toggleGroupList.item', { label: item.label })}
                checked={item.checked}
                {...(item.disabled === undefined ? {} : { disabled: item.disabled })}
                {...(item.description === undefined
                  ? {}
                  : { description: t('ui.toggleGroupList.item', { label: item.description }) })}
                onChange={(checked) => {
                  onToggle(group.id, item.id, checked);
                }}
              />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function ToggleGroupList({ groups, onToggle, headingLevel = 3 }: ToggleGroupListProps) {
  return (
    <div className={styles['toggle-group-list']} data-ui="toggle-group-list">
      {groups.map((group) => (
        <Group key={group.id} group={group} headingLevel={headingLevel} onToggle={onToggle} />
      ))}
    </div>
  );
}
