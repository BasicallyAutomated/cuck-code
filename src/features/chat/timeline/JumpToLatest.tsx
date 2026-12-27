/**
 * "Jump to latest" — shown while the timeline is not following the newest message. It is the ONLY subscriber
 * of the follow flag, so scrolling away from the bottom re-renders this button and nothing else. It steps
 * aside (`suppressed`) while focus is in the history edge: on a short thread view (a phone at 200% text) it
 * would sit over that edge's Retry or "Load earlier" control, hiding the focused control.
 */
import { useCopy } from '../../../copy/index.ts';
import { IconButton } from '@cuckcode/ui';
import type { FollowStore } from '../state/follow-store.ts';
import { useSticky } from '../state/hooks.ts';
import styles from './timeline.module.css';

export interface JumpToLatestProps {
  readonly follow: FollowStore;
  /** Hidden while another control it could cover has focus. */
  readonly suppressed?: boolean;
  readonly onJump: () => void;
}

export function JumpToLatest({ follow, suppressed = false, onJump }: JumpToLatestProps) {
  const t = useCopy();
  const sticky = useSticky(follow);
  if (sticky || suppressed) return null;
  return (
    <div className={styles['jump']}>
      <IconButton icon="arrowDown" variant="secondary" label={t('chat.timeline.jumpToLatest')} onClick={onJump} />
    </div>
  );
}
