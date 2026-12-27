/**
 * The Machines list's words from a row (the copy holds them): the connection badge and the sentence that explains it
 * (worker tunnel contract § 11.3), and the capacity line.
 */
import { formatBytes } from '@cuckcode/ui';
import { LOCALE, type CopyText, type useCopy } from '../../../copy/index.ts';
import { formatCount, pluralForm } from '../../../app/shell/index.ts';
import type { MachineRow } from './merge.ts';

type T = ReturnType<typeof useCopy>;

const whenFormat = new Intl.DateTimeFormat(LOCALE, { dateStyle: 'medium', timeStyle: 'short' });

const when = (iso: string): string => {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : whenFormat.format(date);
};

/** The connection badge: how it reaches the app now, or "Not connected". */
export function routeBadge(t: T, row: MachineRow): CopyText {
  return row.connection === null ? t('fleet.route.badge.offline') : t(`fleet.route.badge.${row.connection.route}`);
}

/** The sentence under the badge: what the route means (and since when), or when and how it last connected. */
export function routeSentences(t: T, row: MachineRow): readonly CopyText[] {
  const { connection } = row;
  if (connection !== null) {
    const detail = t(`fleet.route.detail.${connection.route}`);
    return connection.since === undefined
      ? [detail]
      : [detail, t('fleet.route.since', { when: when(connection.since) })];
  }
  if (row.lastSeenAt === null) return [t('fleet.route.never')];
  return [
    row.lastRoute === null
      ? t('fleet.route.lastNoRoute', { when: when(row.lastSeenAt) })
      : t('fleet.route.last', { when: when(row.lastSeenAt), route: t(`fleet.route.lastRoute.${row.lastRoute}`) }),
  ];
}

/**
 * `{used} of {limit} memory · {jobs} of {maxJobs} jobs`, "Monitored only", or no capacity: "not reported yet" while a
 * worker may still report it, "no worker connected" for a machine reached only by lease (AutoHUB's relay, SSH), which
 * never reports any.
 */
export function capacityText(t: T, row: MachineRow): CopyText {
  const { fleet } = row;
  if (fleet === null) {
    const route = row.connection?.route;
    return route === 'hub-relay' || route === 'ssh'
      ? t('fleet.list.capacityNoWorker')
      : t('fleet.list.capacityUnknown');
  }
  const { reservation, reserved } = fleet;
  if (reservation === null) return t('fleet.badge.monitored');
  return t('fleet.list.capacity', {
    used: formatBytes(reserved.memoryBytes),
    limit: formatBytes(reservation.memoryBytes),
    jobs: formatCount(fleet.jobs.length),
    maxJobs: formatCount(reservation.maxJobs),
  });
}

/** "{count} leases open", or null with none. */
export function leasesText(t: T, row: MachineRow): CopyText | null {
  const count = row.entry?.leases.length ?? 0;
  return count === 0 ? null : t(`fleet.list.leases.${pluralForm(count)}`, { count: formatCount(count) });
}
