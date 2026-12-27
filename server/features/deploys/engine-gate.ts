/**
 * The self-deploy protocol's session gate (./protocol.ts) over the engine (../engine/engine.ts): pausing is the
 * engine's drain (every running turn pauses at its next step boundary, with a checkpoint, and the journal is closed);
 * resuming starts the engine again over the same journal, which resumes every paused turn where it stopped. The
 * engine is not started until `resume()` is first called, so a process that comes up in the middle of a deploy runs no
 * step before `SelfDeploy.recover()` says the deploy has settled.
 */
import type { Engine } from '../engine/engine.ts';
import type { SessionGate } from './protocol.ts';

export interface EngineGate extends SessionGate {
  /** The running engine, or null while sessions are paused (new turns are refused then). */
  engine(): Engine | null;
}

export function engineGate(start: () => Engine): EngineGate {
  let current: Engine | null = null;
  let busy: Promise<void> = Promise.resolve();
  const serial = (body: () => Promise<void>): Promise<void> => {
    busy = busy.then(body, body);
    return busy;
  };
  return {
    engine: () => current,
    paused: () => current === null,
    pause: () =>
      serial(async () => {
        const running = current;
        current = null;
        await running?.stop();
      }),
    resume: () =>
      serial(() => {
        current ??= start();
        return Promise.resolve();
      }),
  };
}
