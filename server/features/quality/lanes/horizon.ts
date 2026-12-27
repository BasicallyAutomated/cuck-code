/**
 * Lane HORIZON's wiring (round two, A5.46; docs/architecture/long-horizon.md):
 *
 *  - the file-state ledger: the runtime's entries kept in the `code_file_state` table (../../acceptance/file-state.ts),
 *    so a session's ledger outlives the turn's runtime (switch `fileStateLedger`);
 *  - the session's start slots: smoke, plan, acceptance, handoff and file ledger (../../sessions/session-start.ts);
 *  - its end gate, `session-end` (../../sessions/session-end.ts; switch `sessionEnd`).
 *
 * Without the acceptance module (whose migrations hold the ledger's table) the ledger stays the runtime's in-memory
 * one, and the ledger slot says nothing.
 */
import { moduleRuns } from '../../../core/running-modules.ts';
import { dbFileState } from '../../acceptance/file-state.ts';
import { sessionEndGate } from '../../sessions/session-end.ts';
import { sessionStartSlots } from '../../sessions/session-start.ts';
import type { QualityLane } from './types.ts';
import { uiFollowsGate } from './ui-follows.ts';

export const horizonQuality: QualityLane = (services, principal) => {
  const fileState = moduleRuns(services, 'acceptance') ? dbFileState(services, principal) : null;
  return {
    ...(fileState === null ? {} : { fileState }),
    // A change the person can use reaches the app's screens (./ui-follows.ts), beside the session's end.
    stopGates: [sessionEndGate(services, principal), uiFollowsGate(services, principal)],
    startSlots: sessionStartSlots(services, principal),
  };
};
