/** The board's sentences for the operations view (ledger A3.25–A3.28); the copy holds the words. */
import type { FleetIdleBlocker, FleetOrphan, FleetPriority } from '../../../api/contract/index.ts';
import type { CopyText, useCopy } from '../../../copy/index.ts';
import { waitText } from '../reasons.ts';

type T = ReturnType<typeof useCopy>;

const timeFormat = new Intl.DateTimeFormat(undefined, { timeStyle: 'short' });
const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });
export const timeOf = (iso: string): string => timeFormat.format(new Date(iso));
export const dateOf = (iso: string): string => dateFormat.format(new Date(iso));

export const priorityText = (t: T, priority: FleetPriority): CopyText => t(`fleet.priority.${priority}`);

export function blockerText(t: T, blocker: FleetIdleBlocker, labels: ReadonlyMap<string, string>): CopyText {
  switch (blocker.kind) {
    case 'pinned': {
      const machine = labels.get(blocker.to) ?? blocker.to;
      return blocker.stated === null
        ? t('fleet.ops.blocker.pinnedUnstated', { machine })
        : t('fleet.ops.blocker.pinnedStated', { machine, reason: blocker.stated });
    }
    case 'not-opted-in':
      return t('fleet.ops.blocker.notOptedIn');
    case 'too-big':
      return t('fleet.ops.blocker.tooBig');
    case 'none':
      return t('fleet.ops.blocker.none');
    case 'gate':
      return waitText(t, blocker.reason);
  }
}

export function outcomeText(t: T, orphan: FleetOrphan): CopyText {
  switch (orphan.outcome) {
    case 'finishing':
      return t('fleet.ops.orphans.outcome.finishing');
    case 'finished':
      return t('fleet.ops.orphans.outcome.finished');
    case 'stopping':
      return t('fleet.ops.orphans.outcome.stopping', {
        time: orphan.graceEndsAt === null ? '' : timeOf(orphan.graceEndsAt),
      });
    case 'stopped':
      return t('fleet.ops.orphans.outcome.stopped');
    case 'stop-failed':
      return t('fleet.ops.orphans.outcome.stopFailed');
    case 'reattached':
      return t('fleet.ops.orphans.outcome.reattached');
  }
}
