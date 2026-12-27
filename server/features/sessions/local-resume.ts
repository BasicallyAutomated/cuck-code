/**
 * The next launch continuing what the last one left (A2.2, local mode): every reply the in-process engine recorded
 * and did not end (../engine/local.ts) is started again here, at start, wired exactly as a new turn of its session
 * (./service.ts › `startInHub`), and live under its own reply id, so the page that sent it re-attaches and sees the
 * events it already had followed by the rest:
 *
 *   open    the journal holds its turn: it continues from there (a drained turn from its pause, a crashed one from its
 *           last step boundary; a call cut off by the crash is reported to the model as not re-run, never run again)
 *   fresh   it never journalled a start (the crash came before its first step): nothing ran, so it starts from its input
 *   ended   the journal says it ended (the crash came after): the run is forgotten
 *
 * Then the turns nobody resumed are ended as interrupted (./sweep.ts with no wait): one engine per app folder, so no
 * other process will finish them. A client-hosted session's run is not resumed (its tool host was the client).
 */
import type { CodeEffort } from '../../../src/api/contract/index.ts';
import type { AppServices } from '../../core/module.ts';
import { localPrincipal } from '../auth/local.ts';
import { localEngineOf } from '../engine/local.ts';
import { toolHostKindOf } from './client-host.ts';
import { ownerOf, sessionAnswering, sessionFor, startInHub } from './service.ts';
import { inReplyLedger } from './reply-ledger.ts';
import { recoverOrphanedTurns } from './sweep.ts';

const choiceOf = (stored: unknown): { readonly modelId?: string; readonly effort?: CodeEffort } => {
  if (typeof stored !== 'object' || stored === null) return {};
  const { modelId, effort } = stored as { readonly modelId?: unknown; readonly effort?: unknown };
  return {
    ...(typeof modelId === 'string' ? { modelId } : {}),
    ...(typeof effort === 'string' ? { effort: effort as CodeEffort } : {}),
  };
};

/**
 * Resumes the engine's open runs that ASKED to be resumed, then ends the rest as interrupted. Returns how many runs
 * were started again.
 *
 * Only a reply whose own session asked this app to update itself resumes (`mayResume`: it waits to read the update's
 * outcome, ../deploys). Any other reply a restart cut off stays ended: the person saw it stop, and a restart nobody
 * asked for never carries on work by itself (2026-11-26). They send a message to carry on.
 */
/** Every open run resumed, as before 2026-11-26 (a verifier's mutant: ./verify-local-agent-loop.test.ts B and C). */
let resumeEverything = false;
export function setResumeEverything(on: boolean): void {
  resumeEverything = on;
}

export async function resumeLocalRuns(
  services: AppServices,
  mayResume: (sessionId: string) => boolean = () => false,
): Promise<number> {
  const engine = localEngineOf(services);
  if (engine === null) return 0;
  const principal = await localPrincipal(services.db, services.now());
  let resumed = 0;
  for (const run of engine.runs()) {
    try {
      const state = await engine.stateOf(run);
      if (state === 'ended') {
        engine.end(run.sessionId, run.runKey);
        continue;
      }
      if (!resumeEverything && !mayResume(run.sessionId)) {
        engine.end(run.sessionId, run.runKey);
        services.log.info(
          { sessionId: run.sessionId, state },
          'engine: a turn the last launch left open was ended, not resumed',
        );
        continue;
      }
      const session = await sessionFor(services, principal, run.sessionId);
      if ((await toolHostKindOf(services, ownerOf(principal), session.id)) === 'client') {
        engine.end(run.sessionId, run.runKey);
        continue;
      }
      const choice = choiceOf(run.choice);
      // The resumed reply's calls are still its message's (./reply-ledger.ts).
      await inReplyLedger(services, ownerOf(principal), session.id, run.runKey, choice, () =>
        startInHub(services, principal, session, run.runKey, run.input, choice, [], false, state),
      );
      resumed += 1;
      services.log.info({ sessionId: run.sessionId, state }, 'engine: resumed a turn the last launch left open');
    } catch (error) {
      engine.end(run.sessionId, run.runKey);
      services.log.warn({ err: error, sessionId: run.sessionId }, 'engine: an open turn could not be resumed');
    }
  }
  await recoverOrphanedTurns(services, (sessionId) => sessionAnswering(services, sessionId), 0);
  return resumed;
}
