/** The board's sentences for the server's structured wait and end reasons (the copy holds the words). */
import { formatBytes } from '@cuckcode/ui';
import type { FleetEndReason, FleetWaitReason } from '../../api/contract/index.ts';
import { formatCount, pluralForm } from '../../app/shell/index.ts';
import type { CopyText, useCopy } from '../../copy/index.ts';

type T = ReturnType<typeof useCopy>;

type Needs = Extract<FleetWaitReason, { readonly kind: 'needs' }>;

function needsText(t: T, reason: Needs): CopyText {
  switch (reason.need) {
    case 'unreported':
      return t('fleet.queue.reason.needsUnreported');
    case 'os':
      return t('fleet.queue.reason.needsOs', { wanted: reason.wanted });
    case 'arch':
      return t('fleet.queue.reason.needsArch', { wanted: reason.wanted });
    case 'gpu':
      return t('fleet.queue.reason.needsGpu');
    case 'vram':
      return t('fleet.queue.reason.needsVram', { wanted: formatBytes(Number(reason.wanted)) });
    case 'feature':
      return t('fleet.queue.reason.needsFeature', { wanted: reason.wanted });
  }
}

export function waitText(t: T, reason: FleetWaitReason): CopyText {
  switch (reason.kind) {
    case 'turn':
      return t('fleet.queue.reason.turn');
    case 'paused':
      return t('fleet.queue.reason.paused');
    case 'jobs':
      return t('fleet.queue.reason.jobs', {
        running: formatCount(reason.running),
        maxJobs: formatCount(reason.maxJobs),
      });
    case 'memory':
      return t('fleet.queue.reason.memory', {
        reserved: formatBytes(reason.reservedBytes),
        reservation: formatBytes(reason.reservationBytes),
      });
    case 'cores':
      return t('fleet.queue.reason.cores', {
        reserved: formatCount(reason.reservedCores),
        reservation: formatCount(reason.reservationCores),
      });
    case 'pressure':
      return t('fleet.queue.reason.pressure', { percent: formatCount(Math.round(reason.someAvg10)) });
    case 'free':
      return t('fleet.queue.reason.free', { free: formatBytes(reason.availableBytes) });
    case 'unreadable':
      return t('fleet.queue.reason.unreadable');
    case 'needs':
      return needsText(t, reason);
    case 'idle':
      return t(reason.unknown ? 'fleet.queue.reason.idleUnknown' : 'fleet.queue.reason.idle');
    case 'tag':
      return t(reason.why === 'untargetable' ? 'fleet.queue.reason.tagUntargetable' : 'fleet.queue.reason.tagWindow', {
        tag: reason.tag,
      });
    case 'reserve':
      return t(reason.slot === 'kept' ? 'fleet.queue.reason.reserveKept' : 'fleet.queue.reason.reserveInteractive');
  }
}

/** The head of the queue names its blocker; the jobs behind it say how many are ahead. */
export function queuedText(t: T, reason: FleetWaitReason, ahead: number): CopyText {
  const text = waitText(t, reason);
  if (ahead === 0) return text;
  return pluralForm(ahead) === 'one'
    ? t('fleet.queue.behind.one', { reason: text })
    : t('fleet.queue.behind.other', { count: formatCount(ahead), reason: text });
}

export function endText(t: T, end: FleetEndReason): CopyText {
  switch (end.kind) {
    case 'thrash-killed':
      return end.capBytes === null
        ? t('fleet.recent.end.thrashKilledNoCap', {
            percent: formatCount(end.stalledPercent),
            seconds: formatCount(end.windowSeconds),
          })
        : t('fleet.recent.end.thrashKilled', {
            cap: formatBytes(end.capBytes),
            percent: formatCount(end.stalledPercent),
            seconds: formatCount(end.windowSeconds),
          });
    case 'oom-killed':
      return end.usedBytes === null
        ? t('fleet.recent.end.oomKilledNoUse', { cap: formatBytes(end.capBytes) })
        : t('fleet.recent.end.oomKilled', { used: formatBytes(end.usedBytes), cap: formatBytes(end.capBytes) });
    case 'idle-stopped':
      return t('fleet.recent.end.idleStopped', { minutes: formatCount(Math.max(1, Math.round(end.idleSeconds / 60))) });
    case 'exec-timeout':
      return t('fleet.recent.end.execTimeout', { seconds: formatCount(end.limitSeconds) });
    case 'pressure-stopped':
      return t('fleet.recent.end.pressureStopped', { percent: formatCount(Math.round(end.someAvg10)) });
    case 'stopped-by':
      return end.by === 'person' ? t('fleet.recent.end.stoppedByPerson') : t('fleet.recent.end.stoppedByAgent');
    case 'orphan-stopped':
      return t('fleet.recent.end.orphanStopped', { seconds: formatCount(end.graceSeconds) });
  }
}
