/**
 * Another instance's outside engine, as this app's sessions use it (L.23 part 1): an `ExternalEnginePort` whose
 * engine runs on a paired instance (./engines-host.ts there), under THAT machine's ceiling for this app, in its
 * folders, with its account. The relay here (server/features/engines/relay.ts) treats it as any engine: its text, its
 * tool calls, its permission prompts (answered by this session's person) and the cost it reports.
 *
 *  - `start` asks the other machine for a lease; its events come back over the coordination channel;
 *  - the other machine ending the lease (its ceiling lowered, Accept workers off, the peer removed) reaches this
 *    session as the engine ending, `stopped`, with the other machine's reason; the channel closing ends it `failed`;
 *  - the account id this app would bill is not sent: the other machine signs its engine in with its own.
 */
import { randomUUID } from 'node:crypto';
import * as z from 'zod';
import type {
  EngineEvent,
  EngineHandle,
  EngineStart,
  ExternalEngineKind,
  ExternalEnginePort,
  PersonDecision,
} from '@cuckcode/agent-runtime';
import { EventChannel } from '../engines/process.ts';
import type { SwarmChannel } from './coordination-wire.ts';

const text = (max: number) => z.string().max(max);
const eventSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('started'), engineSessionId: text(200) }).strict(),
  z.object({ type: z.literal('text.delta'), text: text(100_000) }).strict(),
  z.object({ type: z.literal('tool'), name: text(200), target: text(2000), ok: z.boolean().nullable() }).strict(),
  z.object({ type: z.literal('permission'), requestId: text(200), tool: text(200), target: text(2000) }).strict(),
  z
    .object({
      type: z.literal('cost'),
      costUsd: z.number().nonnegative().nullable(),
      inputTokens: z.number().int().nonnegative().nullable(),
      outputTokens: z.number().int().nonnegative().nullable(),
      // The cached parts and the engine's own duration (ledger 0004); optional, so a peer that sends none still parses.
      cacheReadTokens: z.number().int().nonnegative().nullable().default(null),
      cacheWriteTokens: z.number().int().nonnegative().nullable().default(null),
      durationMs: z.number().int().nonnegative().nullable().default(null),
      modelId: text(200).nullable(),
    })
    .strict(),
  z
    .object({
      type: z.literal('ended'),
      reason: z.enum(['done', 'stopped', 'failed']),
      error: text(2000).nullable(),
    })
    .strict(),
]);
const eventFrame = z.object({ leaseId: z.string().max(80), event: eventSchema }).strict();

interface Running {
  readonly events: EventChannel<EngineEvent>;
  readonly leaseId: string;
}

/** The engines a paired instance lends this app, over one coordination channel. */
export class RemoteEngines {
  readonly #channel: SwarmChannel;
  readonly #running = new Map<string, Running>();

  constructor(channel: SwarmChannel) {
    this.#channel = channel;
    channel.onEvent((name, data) => {
      if (name !== 'engine.event') return;
      const frame = eventFrame.safeParse(data);
      if (!frame.success) return;
      const running = this.#running.get(frame.data.leaseId);
      if (running === undefined) return;
      running.events.push(frame.data.event);
      if (frame.data.event.type === 'ended') this.#finish(frame.data.leaseId);
    });
    channel.onClose(() => {
      for (const leaseId of [...this.#running.keys()]) {
        this.#running.get(leaseId)?.events.push({
          type: 'ended',
          reason: 'failed',
          error: 'the connection to the other instance closed',
        });
        this.#finish(leaseId);
      }
    });
  }

  #finish(leaseId: string): void {
    const running = this.#running.get(leaseId);
    this.#running.delete(leaseId);
    running?.events.end();
  }

  /** How many of this app's sessions run an engine there now. */
  get running(): number {
    return this.#running.size;
  }

  /** The folders the other instance would run an engine in for this app (refused there below Direct). */
  async folders(timeoutMs?: number): Promise<readonly string[]> {
    const answer = await this.#channel.call('engine.folders', {}, timeoutMs);
    const parsed = z.object({ folders: z.array(z.string().min(1).max(1000)).max(200) }).safeParse(answer);
    return parsed.success ? parsed.data.folders : [];
  }

  port(engine: ExternalEngineKind): ExternalEnginePort {
    const channel = this.#channel;
    const leaseOf = (handle: EngineHandle): string => {
      const found = [...this.#running.entries()].find(([, running]) => running.events === handle.events);
      if (found === undefined) throw new Error('that engine is not running on the other instance');
      return found[0];
    };
    return {
      engine,
      probe: async (root) => {
        const answer = await channel.call('engine.probe', { engine, root });
        const parsed = z
          .object({ version: z.string().max(200) })
          .nullable()
          .safeParse(answer);
        return parsed.success ? parsed.data : null;
      },
      start: async (request: EngineStart) => {
        const leaseId = `el_${randomUUID().replace(/-/g, '')}`;
        const events = new EventChannel<EngineEvent>();
        // Registered before the call: the first events can arrive before its answer does.
        this.#running.set(leaseId, { events, leaseId });
        try {
          await channel.call('engine.start', {
            leaseId,
            engine,
            sessionId: request.sessionId,
            root: request.root,
            mode: request.mode,
            modelId: request.modelId,
            resumeId: request.resumeId,
          });
        } catch (error) {
          this.#running.delete(leaseId);
          events.end();
          throw error;
        }
        return { engine, sessionId: request.sessionId, events };
      },
      send: async (handle, message) => {
        await channel.call('engine.send', { leaseId: leaseOf(handle), message });
      },
      answer: async (handle, requestId, decision: PersonDecision) => {
        await channel.call('engine.answer', { leaseId: leaseOf(handle), requestId, decision });
      },
      stop: async (handle, options) => {
        await channel.call('engine.stop', { leaseId: leaseOf(handle), force: options.force });
      },
    };
  }
}
