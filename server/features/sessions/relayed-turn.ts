/**
 * The transcript side of a turn an OUTSIDE engine answers (a paired peer's engine, ./runs-on.ts; Claude Code as the
 * project's Claude account, ./on-claude-code.ts): the engine's words, tool calls and cards as the runtime's steps,
 * streamed into the reply and saved with the turn, and a cost sink that never fails the turn.
 */
import { randomUUID } from 'node:crypto';
import { REASONING_BREAK, type Part, type RuntimeEvent, type Step } from '@cuckcode/agent-runtime';
import type { AppServices } from '../../core/module.ts';
import type { MessagePart } from '../../../src/api/contract/index.ts';
import type { RelaySink, ReportedCostSink } from '../engines/relay.ts';
import { liveTurnsOf } from './live.ts';

type CompactionPart = Extract<MessagePart, { type: 'compaction' }>;

/** The transcript side of a routed turn: its steps as the runtime's, streamed into the reply and saved here. */
export function transcriptOf(services: AppServices, runKey: string, turnId: string) {
  const live = liveTurnsOf(services);
  return transcriptInto(
    (event) => {
      live.emit(runKey, event);
    },
    runKey,
    turnId,
  );
}

/**
 * The same, into any emitter (a crew member's own events: ./crew-on-claude-code.ts). `cardTurn`: the turn a settled
 * card is filed under (the reply's run key).
 *
 * Each of the engine's model steps keeps the words it wrote before its call (2026-11-29: every word went on the
 * reply's last step, so a saved Claude Code reply could only draw all its words after all its calls, never between
 * them as they came): the words since the last step go on the next one, a call's or the reply's last.
 */
export function transcriptInto(emit: (event: RuntimeEvent) => void, cardTurn: string, turnId: string) {
  const steps: Step[] = [];
  let text = '';
  // The engine's reasoning since its last model step: saved on the next one (a call, or the reply's end).
  let thinking = '';
  let thinkingFirstAt: number | null = null;
  let thinkingLastAt: number | null = null;
  let textSinceThinking = false;
  const takeThinking = (): { thinking?: string; thinkingMs?: number } => {
    if (thinking === '') return {};
    const saved = {
      thinking,
      ...(thinkingFirstAt === null || thinkingLastAt === null ? {} : { thinkingMs: thinkingLastAt - thinkingFirstAt }),
    };
    thinking = '';
    textSinceThinking = false;
    thinkingFirstAt = null;
    thinkingLastAt = null;
    return saved;
  };
  const open = new Map<string, string>();
  const sink: RelaySink = {
    text(delta) {
      // The words of the step being written (the reply's view breaks one step's words from the last's: ./view.ts).
      text += delta;
      if (thinking !== '') textSinceThinking = true;
      emit({ type: 'text.delta', turnId, text: delta });
    },
    thinking(delta) {
      if (delta === '') return;
      const at = Date.now();
      // Reasoning after text in the same step reads apart from the reasoning before it (as streamRound does).
      const piece = textSinceThinking ? `${REASONING_BREAK}${delta}` : delta;
      textSinceThinking = false;
      thinking += piece;
      thinkingFirstAt ??= at;
      thinkingLastAt = at;
      emit({ type: 'thinking.delta', turnId, text: piece, at });
    },
    tool(name, target, ok, detail, made) {
      const key = `${name}\u0000${target}`;
      if (ok === null) {
        const call = { id: `peer_${randomUUID().slice(0, 8)}`, name, input: { target } };
        open.set(key, call.id);
        // The call's model step carries the words written before it, as this app's own agent's steps do.
        const step: Step = {
          kind: 'model',
          index: steps.length,
          text,
          toolCalls: [call],
          stopReason: 'tool_use',
          modelId: null,
          tier: null,
          ...takeThinking(),
        };
        text = '';
        steps.push(step);
        emit({ type: 'step', turnId, step });
        return;
      }
      const id = open.get(key) ?? `peer_${randomUUID().slice(0, 8)}`;
      open.delete(key);
      const step: Step = {
        kind: 'tool',
        index: steps.length,
        call: { id, name, input: { target } },
        outcome: ok
          ? { ok: true, value: { target } }
          : { ok: false, reason: 'failed', message: detail === undefined ? target : `${detail} (${target})` },
        decision: 'host',
        durationMs: 0,
        ...(made?.by === undefined ? {} : { by: made.by }),
        ...(made?.inputKey === undefined ? {} : { inputKey: made.inputKey }),
      };
      steps.push(step);
      emit({ type: 'step', turnId, step });
    },
    card(part) {
      // A pending card goes out through the person's wait (./person-answer.ts); an answered one on its reply here.
      if (part.status !== 'pending') emit({ type: 'part', turnId: cardTurn, part: part as unknown as Part });
    },
    question(part) {
      // The engine's question: a card on the reply, answered by the person's next message (./question-parts.ts).
      emit({ type: 'part', turnId: cardTurn, part: part as unknown as Part });
    },
    compacted(event) {
      // Claude Code compacted its own conversation: the divider on the reply, with the numbers IT reported (never this
      // app's estimate, which is of a history Claude Code does not send).
      const part: CompactionPart = {
        type: 'compaction',
        at: new Date().toISOString(),
        tokensBefore: event.tokensBefore,
        tokensAfter: event.tokensAfter,
        focus: null,
        trigger: event.trigger,
        engine: 'claude-code',
      };
      emit({ type: 'part', turnId: cardTurn, part: part as unknown as Part });
    },
  };
  const finalSteps = (modelId: string | null): readonly Step[] => {
    if (text === '' && thinking === '') return steps;
    const last = takeThinking();
    return [
      ...steps,
      { kind: 'model', index: steps.length, text, toolCalls: [], stopReason: 'end_turn', modelId, tier: null, ...last },
    ];
  };
  /**
   * Where a message the person sent mid-turn landed (steering, ./steers.ts): the words so far become a step of their
   * own, so the saved reply reads them before the message and the rest after it; answers how many steps came before.
   */
  const mark = (): number => {
    if (text !== '' || thinking !== '') {
      const step: Step = {
        kind: 'model',
        index: steps.length,
        text,
        toolCalls: [],
        stopReason: 'end_turn',
        modelId: null,
        tier: null,
        ...takeThinking(),
      };
      text = '';
      steps.push(step);
      emit({ type: 'step', turnId, step });
    }
    return steps.length;
  };
  return { sink, finalSteps, mark };
}

/** A cost sink that never fails the turn: a ledger write that fails is logged. */
export function safeCosts(services: AppServices, base: ReportedCostSink | null, sessionId: string): ReportedCostSink {
  return {
    async record(cost) {
      await base?.record(cost).catch((error: unknown) => {
        services.log.warn({ err: error, sessionId }, 'sessions: an outside engine’s reported cost was not recorded');
      });
    },
  };
}
