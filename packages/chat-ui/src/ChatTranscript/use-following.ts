import { useSyncExternalStore } from 'react';
import type { FollowStore } from './follow-store.ts';

/** Whether a transcript follows its newest content (re-renders the caller, and only it, when that changes). */
export function useFollowing(follow: FollowStore): boolean {
  return useSyncExternalStore(follow.subscribe, follow.isSticky);
}
