/**
 * `/loop` in a session (A5.5): the composer's text is parsed HERE (./loop.ts › `parseLoop`) and the count clamped to
 * the app's maximum (`effectiveMax`), whatever the text or a model asked for. Each run is one of the session's own
 * turns (../sessions/service.ts › `reply`), so it is journalled, billed and shown like any other. The condition is the
 * agent's own check: with `until`, every run's prompt asks it to end its reply with `LOOP_DONE` once the condition
 * holds, and the loop stops at the first reply that does. One loop per session at a time; `stop` cancels it at the
 * end of the run in flight (that turn is aborted). Loops live in this process: a relaunch ends them (the turns they
 * ran stay in the session).
 */
import { randomUUID } from 'node:crypto';
import type { CodeLoop, CodeSessionLoop, StreamEvent } from '../../../src/api/contract/index.ts';
import type { Principal } from '../../core/auth/principal.ts';
import { conflict, validation } from '../../core/errors.ts';
import type { AppServices } from '../../core/module.ts';
import { reply, sessionFor } from '../sessions/service.ts';
import { effectiveMax, parseLoop, runLoop, type LoopSpec } from './loop.ts';

/** The line an agent ends its reply with once the loop's condition holds. */
export const LOOP_DONE = 'LOOP-DONE';

interface LiveLoop {
  view: CodeLoop;
  readonly controller: AbortController;
  done: Promise<void>;
}

const loops = new WeakMap<AppServices, Map<string, LiveLoop>>();

function loopsOf(services: AppServices): Map<string, LiveLoop> {
  let found = loops.get(services);
  if (found === undefined) {
    found = new Map();
    loops.set(services, found);
  }
  return found;
}

/** The prompt of run `iteration`: the person's, plus the condition's instruction when there is one. */
export function loopPrompt(spec: LoopSpec, iteration: number, max: number): string {
  if (spec.until === null) return spec.prompt;
  return [
    spec.prompt,
    '',
    `(This is run ${String(iteration)} of at most ${String(max)} of a loop. Check whether this holds: ${spec.until}. ` +
      `If it does, end your reply with a line that says only ${LOOP_DONE}.)`,
  ].join('\n');
}

/** Whether a reply says the condition holds: its last non-empty line is exactly the marker. */
export function saysDone(answer: string): boolean {
  const lines = answer
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '');
  return lines.at(-1) === LOOP_DONE;
}

async function answerOf(events: AsyncGenerator<StreamEvent>): Promise<string> {
  let streamed = '';
  let completed: string | null = null;
  for await (const event of events) {
    if (event.type === 'message.delta') streamed += event.delta;
    else if (event.type === 'message.completed' || event.type === 'message.stopped') completed = event.message.content;
    else if (event.type === 'message.error') throw new Error(event.error.message);
  }
  return completed ?? streamed;
}

export function loopView(services: AppServices, sessionId: string): CodeSessionLoop {
  return { loop: loopsOf(services).get(sessionId)?.view ?? null };
}

/** Starts `/loop` (the composer's whole text) in the person's session `sessionId`. */
export async function startLoop(
  services: AppServices,
  principal: Principal,
  sessionId: string,
  text: string,
): Promise<CodeSessionLoop> {
  await sessionFor(services, principal, sessionId);
  const spec = parseLoop(text.startsWith('/loop') ? text : `/loop ${text}`);
  if (spec === null) throw validation('A loop needs a prompt: /loop [N times] [until <condition>:] <prompt>.');
  const all = loopsOf(services);
  if (all.get(sessionId)?.view.state === 'running') throw conflict('A loop is already running in this session.');
  const max = effectiveMax(spec);
  const controller = new AbortController();
  const live: LiveLoop = {
    view: {
      id: randomUUID(),
      sessionId,
      prompt: spec.prompt,
      until: spec.until,
      maxIterations: max,
      iterations: 0,
      state: 'running',
      stoppedBy: null,
      detail: null,
      startedAt: services.now().toISOString(),
      endedAt: null,
    },
    controller,
    done: Promise.resolve(),
  };
  all.set(sessionId, live);
  let lastAnswer = '';
  live.done = runLoop(spec, {
    signal: controller.signal,
    runOnce: async (_prompt, iteration, signal) => {
      lastAnswer = await answerOf(
        reply(services, principal, sessionId, randomUUID(), loopPrompt(spec, iteration, max), signal),
      );
      live.view = { ...live.view, iterations: iteration };
    },
    conditionMet: () => Promise.resolve(saysDone(lastAnswer)),
  })
    .then((result) => {
      live.view = {
        ...live.view,
        iterations: result.iterations,
        state: 'done',
        // A stop during a run aborts that turn, which the loop sees as a failed run: it was a cancel.
        stoppedBy: controller.signal.aborted ? 'cancelled' : result.stoppedBy,
        detail: result.detail,
        endedAt: services.now().toISOString(),
      };
    })
    .catch((error: unknown) => {
      services.log.warn({ err: error, sessionId }, 'schedules: a loop failed');
      live.view = { ...live.view, state: 'done', stoppedBy: 'failed', endedAt: services.now().toISOString() };
    });
  return { loop: live.view };
}

/** Cancels the session's running loop (the run in flight is aborted). */
export async function stopLoop(
  services: AppServices,
  principal: Principal,
  sessionId: string,
): Promise<CodeSessionLoop> {
  await sessionFor(services, principal, sessionId);
  const live = loopsOf(services).get(sessionId);
  if (live?.view.state !== 'running') return loopView(services, sessionId);
  live.controller.abort();
  await live.done;
  return loopView(services, sessionId);
}

/** Stops every loop (the server is closing). */
export async function stopAllLoops(services: AppServices): Promise<void> {
  const all = [...loopsOf(services).values()];
  for (const live of all) live.controller.abort();
  await Promise.all(all.map((live) => live.done));
}

/** Waits for the session's loop to end (tests and the verifier). */
export async function loopSettled(services: AppServices, sessionId: string): Promise<CodeSessionLoop> {
  await loopsOf(services).get(sessionId)?.done;
  return loopView(services, sessionId);
}
