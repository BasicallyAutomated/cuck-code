/**
 * Where a lane's merge back stands, as the Lanes panel and the lane's chat card show it (src/api/contract/agents.ts ›
 * `LaneMerge`): the lane's status says most of it (`ready` queued, `merging` gated now, `waiting` held by the project
 * folder, `merged`, `abandoned`); what the merge back last said of it (why it waits, the conflicting files, what the
 * gate said, the commit it landed as) is kept beside the record by ./merge-back.ts, in memory: after a restart a lane
 * still waits and still retries, its words come back with its next attempt.
 */
import type { LaneMerge } from '../../../src/api/contract/agents.ts';
import type { CuckLane } from './store.ts';

/** What the merge back last said of a lane. */
export interface MergeNote {
  readonly state: 'waiting' | 'conflict' | 'failed' | 'merged';
  readonly reason: string | null;
  readonly files: readonly string[];
  readonly commit: string | null;
  readonly at: number;
}

/** The lane's merge state from its record and the merge back's last note of it. */
export function laneMergeOf(lane: Pick<CuckLane, 'status'>, note: MergeNote | null): LaneMerge {
  const plain = (state: LaneMerge['state']): LaneMerge => ({ state, reason: null, files: [], commit: null });
  switch (lane.status) {
    case 'merged':
      return { ...plain('merged'), commit: note?.state === 'merged' ? note.commit : null };
    case 'abandoned':
      return plain('abandoned');
    case 'merging':
      return plain('checking');
    case 'ready':
      return plain('ready');
    case 'waiting':
      return { ...plain('waiting'), reason: note?.state === 'waiting' ? note.reason : null };
    case 'active':
    case 'testing':
      if (note?.state === 'conflict') return { ...plain('conflict'), files: note.files, reason: note.reason };
      if (note?.state === 'failed') return { ...plain('failed'), reason: note.reason };
      return plain('working');
  }
}
