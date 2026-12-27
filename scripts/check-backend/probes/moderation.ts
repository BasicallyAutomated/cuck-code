/**
 * Probes for trust and safety (src/api/contract/moderation.ts). The reads are generic (the queue is read with a
 * filter, as the Admin tab asks it); a mute is a harmless write a test account can make and undo. Reports and blocks
 * are never sent: a report reaches real moderators, and a block changes what the test account sees.
 */
import { idOf, type Probes } from './types.ts';

export const moderationProbes: Probes = {
  listModerationCases: { query: () => ({ limit: 20, status: 'open' }) },
  createMute: {
    write: {
      body: () => ({ target: { kind: 'person', id: 'conformance-probe' }, until: null }),
      cleanup: { endpoint: 'deleteMute', path: (result) => ({ muteId: idOf(result) }) },
    },
  },
  createReport: { skip: 'a report reaches real moderators: exercise it by hand on staging' },
  blockPerson: { skip: 'a block changes what the test account sees: exercise it by hand on staging' },
  actOnModerationCases: { skip: 'acts on real cases: exercise it by hand with a moderator account' },
};
