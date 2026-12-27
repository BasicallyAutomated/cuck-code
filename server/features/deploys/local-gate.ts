/**
 * The deploy protocol's session gate in local mode (D.7; ./protocol.ts › SessionGate), over the in-process engine
 * (../engine/local.ts). It starts HELD: the sessions module's start (`resumeLocalRuns`: the turns a drain left open
 * continue from their checkpoints) and every new turn wait for the first `resume()`, which `SelfDeploy.recover()`
 * calls at once when no deploy is open, and only once its job has settled when one is (the process an update put in
 * place, or a rollback put back). So no step of any turn runs on a version before its health gate has passed.
 *
 * Pausing a running app is the runner's restart: Docker's SIGTERM drains the engine (every turn pauses at its next
 * step boundary, ../sessions/module.ts › preClose). `pause()` here holds new turns and the next start; it is used only
 * by a coupling that pauses at submit (a hub), which local mode has none of.
 */
import type { SessionGate } from './protocol.ts';

/**
 * A verifier's planted faults in the sessions' side of the gate (../sessions; never set outside a proof):
 * `startUngated` starts the turns a drain left open without waiting for the gate, `heldTurnsAccepted` lets a new
 * turn run while the sessions are held, `sweepWhileHeld` lets the orphaned-turn sweep end turns a hold keeps paused.
 */
export const deploySessionSeams: { startUngated: boolean; heldTurnsAccepted: boolean; sweepWhileHeld: boolean } = {
  startUngated: false,
  heldTurnsAccepted: false,
  sweepWhileHeld: false,
};
export const DEPLOY_SESSION_MUTANTS = ['startUngated', 'heldTurnsAccepted', 'sweepWhileHeld'] as const;
export type DeploySessionMutant = (typeof DEPLOY_SESSION_MUTANTS)[number];

export interface LocalSessionGate extends SessionGate {
  /** Runs `start` once the sessions may run: now when they may, else at the first `resume()`. */
  whenRunning(start: () => Promise<unknown>): void;
}

export function localSessionGate(log: (line: string) => void = () => undefined): LocalSessionGate {
  let held = true;
  const waiting: (() => Promise<unknown>)[] = [];
  const run = (start: () => Promise<unknown>): void => {
    void start().catch((error: unknown) => {
      log(`deploys: a session start after the gate failed (${error instanceof Error ? error.message : String(error)})`);
    });
  };
  return {
    paused: () => held,
    pause: () => {
      held = true;
      return Promise.resolve();
    },
    // Awaited: the turns a drain left open are running again (their runs reopened) before the outcome is told.
    resume: async () => {
      held = false;
      await Promise.allSettled(
        waiting.splice(0).map(async (start) => {
          try {
            await start();
          } catch (error) {
            log(
              `deploys: a session start after the gate failed (${error instanceof Error ? error.message : String(error)})`,
            );
          }
        }),
      );
    },
    whenRunning(start) {
      if (held) waiting.push(start);
      else run(start);
    },
  };
}
