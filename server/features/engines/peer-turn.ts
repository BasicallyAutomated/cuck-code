/**
 * One turn of a session on a paired peer's engine (ledger L.23; the port is ../swarm/engines-remote.ts, the session
 * wiring ../sessions/runs-on.ts). The peer runs its own Claude Code or OpenCode in one of its own folders, under ITS
 * ceiling for this instance, signed in with its own account; this side relays it like any engine (./relay.ts): its
 * words and tool calls into this instance's transcript, each permission prompt as a card answered HERE, and each cost
 * it reports onto this instance's ledger as reported (not billed here: the peer's account pays).
 *
 * A turn is one message and the engine's answer to it: the engine's `cost` line (its `result`) ends it as done, and
 * the engine is then stopped, so the lease on the peer is given back between turns (the next turn resumes the
 * engine's own session by its id). Stop asks the peer to stop the engine (forced after a grace). The peer going away
 * mid-turn (its channel closed: RemoteEngines ends the run `failed`) is reported as `unavailable`, never as done.
 */
import type {
  EngineEvent,
  EngineHandle,
  EngineStart,
  ExternalEnginePort,
  PersonDecision,
} from '@cuckcode/agent-runtime';
import type { PermissionRequestPart } from '../../../src/api/contract/index.ts';
import { EventChannel } from './process.ts';
import { relayRun, type RelaySink, type RelaySummary, type ReportedCostSink } from './relay.ts';

/** How long Stop waits for the peer's engine to stop before the turn is ended here (and the stop forced). */
export const PEER_STOP_GRACE_MS = 10_000;

export interface PeerTurnRequest extends Omit<EngineStart, 'accountId'> {
  /** What the person said (with any context the session carries across a move). */
  readonly message: string;
}

export interface PeerTurnOptions {
  readonly sink: RelaySink;
  /** The person's answer to a card; `signal` aborts once the turn ended without one (the card is then denied). */
  readonly decide: (card: PermissionRequestPart, signal: AbortSignal) => Promise<PersonDecision>;
  readonly costs: ReportedCostSink;
  /** Whether the peer is still connected: asked when the run fails, to tell "went away" from "failed there". */
  readonly reachable: () => boolean;
}

export interface PeerTurnSummary extends RelaySummary {
  /** The peer went away mid-turn: the session is unavailable, and this turn did not finish. */
  readonly unavailable: boolean;
}

/** Runs one turn on the peer's engine until it ends. Throws only when the peer refused to start it. */
export async function runPeerTurn(
  port: ExternalEnginePort,
  request: PeerTurnRequest,
  options: PeerTurnOptions,
  signal: AbortSignal,
): Promise<PeerTurnSummary> {
  const { message, ...start } = request;
  const handle = await port.start({ ...start, accountId: null }, signal);
  const turn = new EventChannel<EngineEvent>();
  const cards = new AbortController();
  // Set by the abort handler and end(): the casts keep TypeScript from narrowing them to their first value.
  let stopping = false as boolean;
  let finished = false as boolean;
  const stopEngine = (force: boolean): Promise<void> => port.stop(handle, { force }).catch(() => undefined);
  const end = (event: Extract<EngineEvent, { type: 'ended' }>): void => {
    if (finished) return;
    finished = true;
    turn.push(event);
    turn.end();
    cards.abort();
  };
  const onAbort = (): void => {
    if (finished) return;
    stopping = true;
    void stopEngine(false);
    setTimeout(() => {
      if (finished) return;
      end({ type: 'ended', reason: 'stopped', error: null });
      void stopEngine(true);
    }, PEER_STOP_GRACE_MS).unref();
  };
  signal.addEventListener('abort', onAbort, { once: true });
  // The engine's events, one turn's worth: its result (the `cost` line) ends the turn as done.
  void (async () => {
    for await (const event of handle.events) {
      if (finished) break;
      if (event.type === 'ended') {
        end(stopping ? { ...event, reason: 'stopped' } : event);
        break;
      }
      turn.push(event);
      if (event.type === 'cost' && !stopping) {
        end({ type: 'ended', reason: 'done', error: null });
        break;
      }
    }
    end({ type: 'ended', reason: 'failed', error: 'the engine on the other instance stopped reporting' });
  })();
  // The relay answers cards through the handle it was given; the peer knows the run by its own handle.
  const relayed: ExternalEnginePort = {
    engine: port.engine,
    probe: (root, probeSignal) => port.probe(root, probeSignal),
    start: (next, startSignal) => port.start(next, startSignal),
    send: (_handle, text) => port.send(handle, text),
    answer: (_handle, requestId, decision) => port.answer(handle, requestId, decision),
    stop: (_handle, stopOptions) => port.stop(handle, stopOptions),
  };
  const relayedHandle: EngineHandle = { engine: handle.engine, sessionId: handle.sessionId, events: turn };
  try {
    if (!signal.aborted) await port.send(handle, message);
  } catch (error) {
    end({
      type: 'ended',
      reason: 'failed',
      error: error instanceof Error ? error.message : 'the message was not sent',
    });
  }
  if (signal.aborted) onAbort();
  try {
    const summary = await relayRun(relayed, relayedHandle, {
      sink: options.sink,
      decide: (card) => options.decide(card, cards.signal),
      costs: options.costs,
      accountId: null,
      billed: false,
      cwd: start.root,
    });
    const unavailable = summary.state === 'failed' && !options.reachable();
    // Between turns the lease goes back to the peer (the next turn resumes the engine's session by its id).
    if (!unavailable) void stopEngine(false);
    return { ...summary, unavailable };
  } finally {
    signal.removeEventListener('abort', onAbort);
  }
}
