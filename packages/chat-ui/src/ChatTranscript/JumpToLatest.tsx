/**
 * JumpToLatest — "Jump to latest", shown while a transcript is not following its newest message. It is the ONLY
 * subscriber of the follow flag, so scrolling away from the end re-renders this button and nothing else. It steps
 * aside (`suppressed`) while focus is on a control it could cover (a history edge's "Load earlier" or Retry on a short
 * view: a phone at 200% text). It sits over the transcript's foot: its parent is the positioned transcript box.
 */
import { IconButton } from '@cuckcode/ui/internal/IconButton/IconButton.tsx';
import { t } from '@cuckcode/ui/internal/adapters/strings.ts';
import type { FollowStore } from './follow-store.ts';
import { useFollowing } from './use-following.ts';
import styles from './ChatTranscript.module.css';

export interface JumpToLatestProps {
  readonly follow: FollowStore;
  /** Hidden while another control it could cover has focus. */
  readonly suppressed?: boolean;
  /** Back to the newest message: the host moves focus and the view there, and follows again. */
  readonly onJump: () => void;
  /** In a stack of the transcript's corner controls (it does not place itself over the foot). */
  readonly stacked?: boolean;
}

export function JumpToLatest({ follow, suppressed = false, onJump, stacked = false }: JumpToLatestProps) {
  const following = useFollowing(follow);
  if (following || suppressed) return null;
  return (
    <div className={stacked ? undefined : styles['jump']} data-ui="jump-to-latest">
      <IconButton icon="arrowDown" variant="secondary" label={t('ui.chat.phone.latest')} onClick={onJump} />
    </div>
  );
}
