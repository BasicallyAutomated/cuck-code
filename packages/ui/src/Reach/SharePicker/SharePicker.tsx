/**
 * SharePicker — "Share to…" (SharePickerProps): the SharePreview of what arrived, then each group of destinations
 * under its heading as a list of ShareDestinations (or the group's empty line). While one destination is pending the
 * others are disabled, so a share is filed once.
 */
import { useId } from 'react';
import type { SharePickerProps } from '../../types.ts';
import { Heading } from '../../Heading/Heading.tsx';
import { ShareDestination } from '../ShareDestination/ShareDestination.tsx';
import { SharePreview } from '../SharePreview/SharePreview.tsx';
import styles from './SharePicker.module.css';

export function SharePicker({ label, preview, groups, headingLevel = 2 }: SharePickerProps) {
  const busy = groups.some((group) => group.destinations.some((destination) => destination.pending === true));
  const groupIds = useId();
  return (
    <section className={styles['share-picker']} data-ui="share-picker" aria-label={label} aria-busy={busy || undefined}>
      <SharePreview {...preview} headingLevel={headingLevel} />
      {groups.map((group) => {
        const headingId = `${groupIds}-${group.id}`;
        return (
          <div key={group.id} className={styles['group']}>
            <Heading level={headingLevel} size="sm" id={headingId}>
              {group.label}
            </Heading>
            {group.destinations.length === 0 ? (
              group.empty === undefined ? null : (
                <p className={styles['empty']}>{group.empty}</p>
              )
            ) : (
              <ul className={styles['list']} aria-labelledby={headingId}>
                {group.destinations.map((destination) => (
                  <li key={destination.id}>
                    <ShareDestination
                      {...destination}
                      disabled={destination.disabled === true || (busy && destination.pending !== true)}
                    />
                  </li>
                ))}
              </ul>
            )}
          </div>
        );
      })}
    </section>
  );
}
