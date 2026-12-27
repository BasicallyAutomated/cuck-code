/**
 * Activity recording (local mode; P.8 and P.15, the app halves; L.21): what the local app keeps for a linked hub
 * besides its project set, and what it shows on the desktop.
 *
 *   ./outbox.ts     the one door: a row for the linked hub, in the producer's transaction, once per event
 *   ./turn.ts       the app's own tool recording, from each turn's steps: `insight` rows
 *   ./attention.ts  attention items: in-app notifications and turn ends, as `attention` rows (and desktop notes)
 *   ./sweep.ts      at each launch, what a moment missed, kept again (a no-op for what is already kept)
 *   ./payloads.ts   the insight and attention payloads (their wire is the SDK's, hub/insight.ts)
 *   ./changes.ts    the change times a deploy row carries (C4d.2): commits, lane merges and deploys per project
 *
 * The spend rows are the ledger's (../ledger/hub-spend.ts › enqueueLocalSpend) and the desktop notes the
 * notifications module's (../notifications/desktop.ts). The rows wait in the app link's outbox; this module's one
 * table holds the change marks (./migrations).
 */
import { defineModule } from '../../core/module.ts';
import { laneWorkspacesOf } from '../lanes/workspace.ts';
import { hasChangeMarks, keepChangeMarks, mergeMarkOf } from './changes.ts';
import { activitySeams } from './outbox.ts';
import { sweepActivity } from './sweep.ts';

export const activityRecordingModule = defineModule({
  id: 'activity-recording',
  migrations: new URL('./migrations/', import.meta.url),
  http(app, services) {
    // C4d.2: lane records live in memory, so a merge is kept as a change mark the moment it happens; a deploy after a
    // relaunch then still carries its `mergedAt`.
    laneWorkspacesOf(services).onMerged((lane) => {
      void (async () => {
        if (!activitySeams.keepMergeAtMerge()) return;
        if (!(await hasChangeMarks(services.db))) return;
        await keepChangeMarks(services.db, lane.projectId, [mergeMarkOf(lane, services.now())]);
      })().catch((error: unknown) => {
        services.log.warn({ err: error, laneId: lane.id }, 'activity-recording: a lane merge could not be kept');
      });
    });
    app.addHook('onReady', () => {
      // Not awaited: a launch never waits on the sweep, and the runner sends what it keeps at its next drain.
      sweepActivity(services).then(
        (added) => {
          if (added > 0) services.log.info({ added }, 'activity-recording: the sweep kept rows a moment missed');
        },
        (error: unknown) => {
          services.log.warn({ err: error }, 'activity-recording: the launch sweep failed');
        },
      );
      return Promise.resolve();
    });
  },
});
