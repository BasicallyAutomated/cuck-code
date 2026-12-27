/**
 * The settings dialog's navigation where there is room for it beside the groups: one row per group (its icon and
 * title, described by its one-line summary), the open one in the current look. ↑ and ↓ move between rows, Enter or
 * a click opens one, and hovering or focusing a row fetches that group's code (never its data) so it opens at once.
 */
import { memo, useRef, type KeyboardEvent } from 'react';
import type { SettingsGroupId } from '../../api/contract/index.ts';
import { useServices } from '../../app/services.ts';
import { useCopy } from '../../copy/index.ts';
import { NavAction, VisuallyHidden } from '@cuckcode/ui';
import type { SettingsGroup } from './settings-groups.ts';
import { prefetchGroup } from './settings-registry.ts';
import styles from './settings.module.css';

export interface SettingsNavProps {
  readonly groups: readonly SettingsGroup[];
  readonly current: SettingsGroupId | null;
  readonly onOpen: (group: SettingsGroupId) => void;
}

export const SettingsNav = memo(function SettingsNav({ groups, current, onOpen }: SettingsNavProps) {
  const t = useCopy();
  const { platform } = useServices();
  const rows = useRef<(HTMLButtonElement | null)[]>([]);

  const move = (event: KeyboardEvent<HTMLButtonElement>, index: number): void => {
    const step = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0;
    if (step === 0) return;
    event.preventDefault();
    const next = (index + step + groups.length) % groups.length;
    rows.current[next]?.focus();
  };

  return (
    <ul className={styles['nav-list']}>
      {groups.map((group, index) => (
        <li
          key={group.id}
          className={
            group.id === current ? `${styles['nav-row'] ?? ''} ${styles['nav-row-current'] ?? ''}` : styles['nav-row']
          }
          onPointerEnter={() => {
            prefetchGroup(group.id, platform);
          }}
        >
          <NavAction
            ref={(element) => {
              rows.current[index] = element;
            }}
            placement="drawer"
            icon={group.icon}
            label={t(group.titleKey)}
            current={group.id === current}
            aria-describedby={`settings-nav-${group.id}`}
            onClick={() => {
              onOpen(group.id);
            }}
            onFocus={() => {
              prefetchGroup(group.id, platform);
            }}
            onKeyDown={(event) => {
              move(event, index);
            }}
          />
          <VisuallyHidden id={`settings-nav-${group.id}`}>{t(group.summaryKey)}</VisuallyHidden>
        </li>
      ))}
    </ul>
  );
});
