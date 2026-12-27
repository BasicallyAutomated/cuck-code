/**
 * Merge back's view model (server/features/lanes/merge-back.ts), shared by the Lanes panel and a lane's chat card
 * (./merge.tsx, ./LaneCard.tsx): each merge state's tone, when Merge back is offered (an open lane not queued yet:
 * working, back with a conflict, or after its checks failed), the shared lanes query key, a session's own lane, and
 * one line for where a lane's merge stands.
 */
import type { LaneMergeState, LaneSummary } from '../../../../api/contract/index.ts';
import { useCopy } from '../../../../copy/index.ts';
import type { Tone } from '@cuckcode/ui';
import { useWorkspace } from '../../state/workspace.ts';

export const MERGE_TONE: Readonly<Record<LaneMergeState, Tone>> = {
  working: 'accent',
  ready: 'neutral',
  checking: 'neutral',
  waiting: 'warning',
  conflict: 'danger',
  failed: 'danger',
  merged: 'success',
  abandoned: 'neutral',
};

/**
 * Whether Merge back is offered for `lane`: open on this machine, not queued or being merged, and with commits to give
 * (a lane with nothing ahead of its base has nothing to merge: its way out is Discard).
 */
export const mergeBackOffered = (lane: Pick<LaneSummary, 'merge' | 'machineId' | 'ahead'>): boolean =>
  lane.machineId === null &&
  lane.ahead !== 0 &&
  (lane.merge.state === 'working' || lane.merge.state === 'conflict' || lane.merge.state === 'failed');

/**
 * Whether Discard is offered for `lane`: a chat's own lane (a task's branch or a crew's lane ends with its work),
 * open on this machine and not being merged.
 */
export const discardOffered = (lane: Pick<LaneSummary, 'merge' | 'machineId' | 'mergesItself'>): boolean =>
  lane.mergesItself &&
  lane.machineId === null &&
  lane.merge.state !== 'checking' &&
  lane.merge.state !== 'merged' &&
  lane.merge.state !== 'abandoned';

/** Whether `lane` is still open (not merged back, not discarded). */
export const laneOpen = (lane: Pick<LaneSummary, 'merge'>): boolean =>
  lane.merge.state !== 'merged' && lane.merge.state !== 'abandoned';

/** A merge back under way: read again every few seconds. */
export const mergeUnderWay = (lane: Pick<LaneSummary, 'merge'>): boolean =>
  lane.merge.state === 'ready' || lane.merge.state === 'checking' || lane.merge.state === 'waiting';

/** The lanes query key of the open project (the panel and the chat card share it). */
export const useLanesKey = () => {
  const { keys } = useWorkspace();
  return [...keys.root, 'lanes'] as const;
};

/** The session's newest lane (its open one, or the one it last merged back), or null (the card shows open ones only). */
export const laneOfSession = (lanes: readonly LaneSummary[], sessionId: string): LaneSummary | null =>
  lanes
    .filter((lane) => lane.sessionIds.includes(sessionId) && lane.merge.state !== 'abandoned')
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0] ?? null;

/** One line: where the lane's merge back stands, and why when it waits, conflicts or failed. */
export function useMergeLine(): (lane: LaneSummary) => string {
  const t = useCopy();
  return (lane) => {
    const { merge, base } = lane;
    switch (merge.state) {
      case 'working':
      case 'ready':
      case 'checking':
      case 'abandoned':
        return t(`code.lanes.merge.${merge.state}`);
      case 'waiting':
        return merge.reason === null
          ? t('code.lanes.merge.waitingUnknown')
          : t('code.lanes.merge.waiting', { reason: merge.reason });
      case 'conflict':
        return merge.files.length === 0
          ? t('code.lanes.merge.conflictUnknown', { base })
          : t('code.lanes.merge.conflict', { base, files: merge.files.join(', ') });
      case 'failed':
        return t('code.lanes.merge.failed', { base, reason: merge.reason ?? '' });
      case 'merged':
        return merge.commit === null
          ? t('code.lanes.merge.mergedNoCommit', { base })
          : t('code.lanes.merge.merged', { base, commit: merge.commit.slice(0, 7) });
    }
  };
}
