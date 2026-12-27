/**
 * Admission for the engine's in-process agents (A2b.17): the engine counts the agents it is running (turns and
 * subagents alike) and starts a new one only while its own group, and the machine, have room for it. A new agent
 * that does not fit WAITS in a visible queue with the reason ("the engine is using 1.2 of its 1.5 GB"), and starts
 * when room comes back. Nothing is ever killed or refused here: the alternative to queueing is the kernel killing the
 * whole engine, with every agent in it.
 *
 * The checks, in order (the first that fails is the reason shown):
 *   1. an optional cap on how many agents run at once;
 *   2. the machine is not under memory pressure (PSI `/proc/pressure/memory`): the pressure ladder's first step;
 *   3. the engine's own group is not under pressure (its `memory.pressure`);
 *   4. the engine's use, plus what the running agents are expected to add and one more agent, stays under
 *      `highWater` of its cap (`memory.current` minus droppable cache, vs `memory.max`). Without a cap: the machine's
 *      MemAvailable keeps a margin after one more agent.
 *
 * What one agent costs is LEARNED: (use − the engine's use with no agent running) / agents running, kept as a
 * slowly decaying maximum (a peak, not an average, so a burst is remembered), never below `minAgentBytes`. With no
 * agent running the estimate is not needed to admit (there is nothing to wait for), only the high-water mark.
 */
import type { Pressure } from './pressure.ts';

const MIB = 1024 ** 2;

export interface MemorySample {
  /** The engine group's cap; null when uncapped. */
  readonly capBytes: number | null;
  /** The group's use (memory.current minus inactive file cache). */
  readonly usedBytes: number;
  /** Uncapped: the machine's MemAvailable and MemTotal; null when unknown. */
  readonly machine: { readonly availableBytes: number; readonly totalBytes: number } | null;
  readonly groupPressure: Pressure | null;
  readonly machinePressure: Pressure | null;
}

export type HoldReason =
  | { readonly kind: 'agent_limit'; readonly running: number; readonly limit: number }
  | { readonly kind: 'machine_pressure'; readonly some10: number; readonly full10: number }
  | { readonly kind: 'engine_pressure'; readonly some10: number; readonly full10: number }
  | {
      readonly kind: 'engine_memory';
      readonly usedBytes: number;
      readonly capBytes: number;
      /** What the next agent is expected to need. */
      readonly agentBytes: number;
    }
  | {
      readonly kind: 'machine_memory';
      readonly availableBytes: number;
      readonly agentBytes: number;
    };

export type HoldReasonKind = HoldReason['kind'];

export interface AdmissionOptions {
  /** Reads the engine's group and the machine now (./index.ts `sampleEngineMemory`); a test passes its own. */
  readonly sample: () => Promise<MemorySample>;
  /** The share of the cap the engine may plan to fill (default 0.8). */
  readonly highWater?: number;
  /** PSI some/full avg10 (percent) at or above which the engine's own group counts as under pressure (10 / 2). */
  readonly engineSome?: number;
  readonly engineFull?: number;
  /** The same for the whole machine (20 / 5): pressure from outside the engine stops new admissions too. */
  readonly machineSome?: number;
  readonly machineFull?: number;
  /** Uncapped: the share of MemTotal kept free after one more agent (0.1). */
  readonly machineMargin?: number;
  /** The smallest an agent is assumed to cost (64 MiB). */
  readonly minAgentBytes?: number;
  /** At most this many agents at once; omitted: memory decides alone. */
  readonly maxAgents?: number;
  /** How often a waiting queue (and a running engine) is re-sampled (500 ms). */
  readonly recheckMs?: number;
  readonly now?: () => number;
  /** Called whenever the queue or the running count changes (the status a host shows). */
  readonly onChange?: (status: AdmissionStatus) => void;
  readonly onError?: (error: unknown) => void;
}

export interface AgentRequest {
  /** What the agent is, for the queue ("session 3f2…", "subagent explorer"). */
  readonly label: string;
  /** Higher first (interactive sessions above automations above background work); ties first come first. */
  readonly priority?: number;
  /**
   * A subagent of an agent that is running (and may be waiting on it). It is admitted while the engine is under its
   * high-water mark without the planned room for one more agent, so a parent never waits forever on a child the
   * estimate keeps out; pressure still holds it.
   */
  readonly child?: boolean;
  readonly signal?: AbortSignal;
  /** Told this agent's place and reason while it waits, whenever either changes. */
  readonly onQueue?: (queued: QueuedAgent) => void;
}

export interface AgentSlot {
  readonly id: string;
  /** How long the agent waited before it started (0 when admitted at once). */
  readonly waitedMs: number;
  /** The reason it waited, the last one shown; null when admitted at once. */
  readonly heldFor: HoldReason | null;
  /** The agent ended: its room goes back (idempotent). */
  release(): void;
}

export interface QueuedAgent {
  readonly id: string;
  readonly label: string;
  readonly priority: number;
  /** 1 = next to start. */
  readonly position: number;
  readonly since: number;
  readonly reason: HoldReason | null;
}

export interface AdmissionStatus {
  readonly running: number;
  readonly queued: readonly QueuedAgent[];
  /** What one more agent is expected to need now. */
  readonly agentBytes: number;
  readonly last: MemorySample | null;
  readonly admitted: number;
  /** Agents that had to wait before starting (all time). */
  readonly held: number;
}

export interface AgentAdmission {
  /** Resolves when the agent may start (at once when there is room); rejects only if its signal aborts. */
  acquire(request: AgentRequest): Promise<AgentSlot>;
  status(): AdmissionStatus;
  /** Stops the re-sampling timer (pending waits stay pending until released or aborted). */
  close(): void;
}

interface Waiter {
  readonly id: string;
  readonly label: string;
  readonly priority: number;
  readonly child: boolean;
  readonly since: number;
  reason: HoldReason | null;
  shown: string;
  readonly onQueue: ((queued: QueuedAgent) => void) | undefined;
  readonly resolve: (slot: AgentSlot) => void;
  readonly detach: () => void;
}

export function createAdmission(options: AdmissionOptions): AgentAdmission {
  const highWater = options.highWater ?? 0.8;
  const engineSome = options.engineSome ?? 10;
  const engineFull = options.engineFull ?? 2;
  const machineSome = options.machineSome ?? 20;
  const machineFull = options.machineFull ?? 5;
  const margin = options.machineMargin ?? 0.1;
  const minAgent = options.minAgentBytes ?? 64 * MIB;
  const recheckMs = options.recheckMs ?? 500;
  const now = options.now ?? Date.now;
  const queue: Waiter[] = [];
  let running = 0;
  let admitted = 0;
  let held = 0;
  let ids = 0;
  let estimate = minAgent;
  let baseline: number | null = null;
  let last: MemorySample | null = null;
  let pumping: Promise<void> | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let closed = false;

  const status = (): AdmissionStatus => ({
    running,
    queued: queue.map((waiter, index) => ({
      id: waiter.id,
      label: waiter.label,
      priority: waiter.priority,
      position: index + 1,
      since: waiter.since,
      reason: waiter.reason,
    })),
    agentBytes: estimate,
    last,
    admitted,
    held,
  });
  const changed = (): void => {
    const snapshot = status();
    for (const entry of snapshot.queued) {
      const waiter = queue.find((candidate) => candidate.id === entry.id);
      const key = `${String(entry.position)}:${JSON.stringify(entry.reason)}`;
      if (waiter?.onQueue === undefined || waiter.shown === key) continue;
      waiter.shown = key;
      waiter.onQueue(entry);
    }
    options.onChange?.(snapshot);
  };

  /** Learns what an agent costs from a sample taken with `running` agents. */
  const learn = (sample: MemorySample): void => {
    if (running === 0) {
      baseline = baseline === null ? sample.usedBytes : Math.round((baseline + sample.usedBytes) / 2);
      return;
    }
    const base = baseline ?? 0;
    const perAgent = Math.max(0, sample.usedBytes - base) / running;
    estimate = Math.max(minAgent, perAgent, Math.round(estimate * 0.98));
  };

  /** Null: the next agent may start now. */
  const decide = (sample: MemorySample, child: boolean): HoldReason | null => {
    if (options.maxAgents !== undefined && running >= options.maxAgents)
      return { kind: 'agent_limit', running, limit: options.maxAgents };
    const machine = sample.machinePressure;
    if (machine !== null && (machine.some10 >= machineSome || machine.full10 >= machineFull))
      return { kind: 'machine_pressure', some10: machine.some10, full10: machine.full10 };
    const group = sample.groupPressure;
    if (group !== null && (group.some10 >= engineSome || group.full10 >= engineFull))
      return { kind: 'engine_pressure', some10: group.some10, full10: group.full10 };
    if (sample.capBytes !== null) {
      const ceiling = sample.capBytes * highWater;
      // The running agents count at least what they are expected to need (one just started has not grown yet).
      const planned = Math.max(sample.usedBytes, (baseline ?? 0) + estimate * running);
      const fits = running === 0 || child ? sample.usedBytes < ceiling : planned + estimate <= ceiling;
      return fits
        ? null
        : { kind: 'engine_memory', usedBytes: sample.usedBytes, capBytes: sample.capBytes, agentBytes: estimate };
    }
    // Uncapped: with nothing running (or for a child) there is nothing in the engine to wait for; PSI above still
    // stops admissions when something else is filling the machine.
    if (sample.machine !== null && running > 0 && !child) {
      const left = sample.machine.availableBytes - estimate;
      if (left < sample.machine.totalBytes * margin)
        return { kind: 'machine_memory', availableBytes: sample.machine.availableBytes, agentBytes: estimate };
    }
    return null;
  };

  const schedule = (): void => {
    if (closed || timer !== null || (queue.length === 0 && running === 0)) return;
    timer = setTimeout(() => {
      timer = null;
      void pump();
    }, recheckMs);
    timer.unref();
  };

  const admit = (waiter: Waiter): void => {
    running += 1;
    admitted += 1;
    if (waiter.reason !== null) held += 1;
    waiter.detach();
    let released = false;
    waiter.resolve({
      id: waiter.id,
      waitedMs: now() - waiter.since,
      heldFor: waiter.reason,
      release() {
        if (released) return;
        released = true;
        running -= 1;
        changed();
        void pump();
      },
    });
  };

  const pass = async (): Promise<void> => {
    let sample: MemorySample | null = null;
    try {
      sample = await options.sample();
    } catch (error) {
      options.onError?.(error);
    }
    if (sample !== null) {
      last = sample;
      learn(sample);
    }
    let moved = false;
    while (queue.length > 0) {
      const head = queue[0];
      if (head === undefined) break;
      // An unreadable sample admits by the agent cap alone (never stalls the engine on a missing /proc).
      const reason =
        sample === null
          ? options.maxAgents !== undefined && running >= options.maxAgents
            ? ({ kind: 'agent_limit', running, limit: options.maxAgents } as const)
            : null
          : decide(sample, head.child);
      if (reason !== null) {
        for (const waiter of queue) waiter.reason = reason;
        break;
      }
      queue.shift();
      admit(head);
      moved = true;
      // ONE agent per pass: the next is decided on a fresh sample, once this one has had time to grow (a burst of
      // agents admitted on one reading would all be counted at a guess).
      break;
    }
    if (moved || queue.length > 0) changed();
  };

  const pump = (): Promise<void> => {
    if (pumping !== null) return pumping;
    // A call that arrives during a pass is answered by the next one (`schedule`, `recheckMs` later).
    pumping = pass().finally(() => {
      pumping = null;
      schedule();
    });
    return pumping;
  };

  return {
    acquire(request) {
      return new Promise<AgentSlot>((resolve, reject) => {
        const signal = request.signal;
        const aborted = (): Error =>
          signal?.reason instanceof Error ? signal.reason : new Error('the agent stopped waiting');
        if (signal?.aborted === true) {
          reject(aborted());
          return;
        }
        ids += 1;
        const onAbort = (): void => {
          const index = queue.indexOf(waiter);
          if (index >= 0) {
            queue.splice(index, 1);
            changed();
          }
          reject(aborted());
        };
        const waiter: Waiter = {
          id: `agent-${String(ids)}`,
          label: request.label,
          priority: request.priority ?? 0,
          child: request.child ?? false,
          since: now(),
          reason: null,
          shown: '',
          onQueue: request.onQueue,
          resolve,
          detach: () => signal?.removeEventListener('abort', onAbort),
        };
        signal?.addEventListener('abort', onAbort, { once: true });
        const at = queue.findIndex((other) => other.priority < waiter.priority);
        if (at < 0) queue.push(waiter);
        else queue.splice(at, 0, waiter);
        void pump();
      });
    },
    status,
    close() {
      closed = true;
      if (timer !== null) clearTimeout(timer);
      timer = null;
    },
  };
}
