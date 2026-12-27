/**
 * The engine's agents go through admission (A2b.17, ../../core/memory-guard): a turn (an agent's run, a session's
 * reply or a subagent's task) starts only when the engine's group and the machine have room for it, and waits in the
 * queue with its reason otherwise. Wrapping the runtime here keeps the rule in one place: every host that runs turns
 * on this runtime (the session service, the crew, a resumed engine) gets it, and none can forget it.
 *
 *   const runtime = admittedRuntime(runtimeFor(…), guard.admission, { label: (id) => `session ${id}` });
 *   createCrew({ runtime: admittedRuntime(crewRuntime, guard.admission, { child: true }), … });
 *
 * While a turn waits, `onWait` is told its place and reason (the Code tab's "Waiting to start" card, the CLI's
 * status line, the server log); when it starts, `onStart` says how long it waited. The slot goes back when the turn
 * ends however it ends (finished, failed, stopped, drained).
 */
import type { AgentRuntime, Turn } from '@cuckcode/agent-runtime';
import type { AgentAdmission, AgentSlot, HoldReason, QueuedAgent } from '../../core/memory-guard/index.ts';

export interface AdmittedOptions {
  /** The queue's name for a session's agent (default `agent <sessionId>`). */
  readonly label?: (sessionId: string) => string;
  /** Higher first: interactive sessions above automations above background work (default 0). */
  readonly priority?: number;
  /** This runtime runs subagents of agents already running (./../../core/memory-guard/admission.ts `child`). */
  readonly child?: boolean;
  /** The turn waits: its place in the queue and why (called again when either changes). */
  readonly onWait?: (sessionId: string, queued: QueuedAgent) => void;
  /** The turn starts; `heldFor` is the last reason it waited for (null: it started at once). */
  readonly onStart?: (sessionId: string, waitedMs: number, heldFor: HoldReason | null) => void;
}

/** Waits for a slot; `onWait` hears the agent's place and reason while it waits. */
function slotFor(
  admission: AgentAdmission,
  sessionId: string,
  signal: AbortSignal,
  options: AdmittedOptions,
): Promise<AgentSlot> {
  const onWait = options.onWait;
  return admission.acquire({
    label: options.label?.(sessionId) ?? `agent ${sessionId}`,
    priority: options.priority ?? 0,
    child: options.child ?? false,
    signal,
    ...(onWait === undefined
      ? {}
      : {
          onQueue: (queued: QueuedAgent) => {
            onWait(sessionId, queued);
          },
        }),
  });
}

export function admittedRuntime(
  runtime: AgentRuntime,
  admission: AgentAdmission,
  options: AdmittedOptions = {},
): AgentRuntime {
  // A drain (an engine update) also ends the waits: a turn that never started is not left to start after the drain.
  const draining = new AbortController();
  return {
    ...runtime,
    async runTurn(sessionId, input, io, signal): Promise<Turn> {
      if (draining.signal.aborted) throw new EngineDraining();
      const slot = await slotFor(admission, sessionId, AbortSignal.any([signal, draining.signal]), options).catch(
        (error: unknown) => {
          throw draining.signal.aborted ? new EngineDraining() : error;
        },
      );
      options.onStart?.(sessionId, slot.waitedMs, slot.heldFor);
      try {
        return await runtime.runTurn(sessionId, input, io, signal);
      } finally {
        slot.release();
      }
    },
    // Open turns resume one at a time (the runtime's own order): one slot holds the whole pass.
    async resumeOpenTurns(ioFor, signal): Promise<readonly Turn[]> {
      const slot = await slotFor(admission, 'resume', AbortSignal.any([signal, draining.signal]), {
        ...options,
        label: () => 'resumed turns',
      }).catch((error: unknown) => {
        if (draining.signal.aborted) return null;
        throw error;
      });
      if (slot === null) return [];
      try {
        return await runtime.resumeOpenTurns(ioFor, signal);
      } finally {
        slot.release();
      }
    },
    async drain(): Promise<void> {
      draining.abort();
      await runtime.drain();
    },
  };
}

/** A turn that was still waiting to start when the engine began to drain: it never ran; send it again. */
export class EngineDraining extends Error {
  constructor() {
    super('the engine is updating: this turn was waiting to start and did not run');
    this.name = 'EngineDraining';
  }
}
