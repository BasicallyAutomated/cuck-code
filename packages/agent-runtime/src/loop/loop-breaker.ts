/**
 * The turn loop's loop breaker, one place for both kinds of loop a model falls into inside one turn (2026-12-01,
 * "SlingShot Example": a Plan-mode qwen3.8-27b that wanted to write a file, which Plan mode does not offer, rewrote its
 * to-do list twenty times across two turns, thinking up to 60,000 characters before each, and never submitted a plan):
 *
 *  - REPEATS (the shared detector, ../supervisor/repeats.ts): the same tool with the same or nearly the same input
 *    `sameInput` times in a row, or the same bookkeeping tool `idleRepeats` times in a row with nothing changed. The
 *    first time, a note goes into the next model request naming the expected next action (Plan mode: submit_plan;
 *    otherwise: do the step or say what blocks you). If it goes on: in Plan mode, when the port can force a tool
 *    (`ModelPort.toolChoice`) and submit_plan is offered, the next call is held to submit_plan for one step (it is
 *    offered alone); otherwise, or when even that step does not submit the plan, the turn ends with a note to the person.
 *  - CHURN (./churn.ts): activity without progress with other calls in between, the same call, one file read again
 *    and again, the same text written over and over, since the turn last changed something. No note helps there (the
 *    model is circling, not stuck on one call): the turn ends at once with a note asking the person how to go on.
 *  - OVERTHINKING: `overthinkRounds` rounds in a row of long reasoning (`longThinkingChars`) that changed nothing step
 *    the effort down one level for at most `lowerEffortRounds` calls; the person's own effort comes back as soon as a
 *    call changes something (or the plan is submitted), or when those calls are used. A per-turn override: the
 *    session's saved effort is never touched. Each change is a short system note to the person.
 *  - THOUGHT LOOPS (./thought-loop.ts; 2026-12-21): inside ONE call, the same passage of reasoning (or of its
 *    words) `times` times in a row. The loop cuts the call as it streams (`thoughtLoops`), then asks here
 *    (`cutThought`): the person gets a note, the model is told what it repeated and to take the next step, and the
 *    effort is lowered as for overthinking. The `MAX_THOUGHT_CUTS`-th cut in one turn ends it, asking the person.
 *    Off with `overthinking` (the "thoughtLoops" protection).
 *
 * Pure state over the turn's rounds; the loop asks it before each call (`forcedTool`, `effort`) and tells it each
 * round (`afterRound`). Off unless the host passes settings (`LoopDeps.loopBreaker`), fixed or read for each turn
 * (`breakerForTurn`): a project may turn either half off (`repeats`, `overthinking`; the supervisor's protections
 * "loops" and "thoughtLoops"), and off it notes nothing and changes nothing.
 */
import { MODEL_EFFORTS, type ModelEffort } from './request.ts';
import { churnWatch, DEFAULT_CHURN, type ChurnLimits } from './churn.ts';
import { stableKey, trailingRepeat, type TrailingCall, type TrailingRepeat } from '../supervisor/repeats.ts';
import type { AgentSession, Mode } from '../types.ts';
import { blockExcerpt, DEFAULT_THOUGHT_LOOP, type ThoughtLoop, type ThoughtLoopSettings } from './thought-loop.ts';

export interface LoopBreakerSettings {
  /** The same tool with the same (or nearly the same) input this many times in a row is a loop. */
  readonly sameInput: number;
  /** The same bookkeeping tool (a to-do list) this many times in a row, nothing changed, is a loop. */
  readonly idleRepeats: number;
  /**
   * The bookkeeping tools: the agent's own to-do list, which does none of the work. Only these count as idle repeats,
   * and only their inputs count when nearly (not exactly) the same.
   */
  readonly bookkeepingTools: readonly string[];
  /** How alike two inputs must be to count as nearly the same (0 to 1: the share of their words in common). */
  readonly similarity: number;
  /** A round whose reasoning is at least this long (characters) and changes nothing overthinks. */
  readonly longThinkingChars: number;
  /** This many overthinking rounds in a row lower the effort one level. */
  readonly overthinkRounds: number;
  /** For at most this many calls (the person's effort is back sooner when one changes something). */
  readonly lowerEffortRounds: number;
  /** Activity without progress inside the turn (./churn.ts; absent: DEFAULT_CHURN). Off with `repeats`. */
  readonly churn?: ChurnLimits;
  /** Repeated calls are noted, then held or ended (absent: on). Off: a repeat is never noted. */
  readonly repeats?: boolean;
  /** Overthinking lowers the effort (absent: on). Off: the person's effort always, and no thought loop is cut. */
  readonly overthinking?: boolean;
  /** A call whose reasoning or words repeat the same passage is cut as it streams (absent: never). */
  readonly thoughtLoops?: ThoughtLoopSettings;
}

/** The breaker's settings for every turn, or read for each turn (null: no breaker in that turn). */
export type LoopBreakerSource =
  LoopBreakerSettings | ((session: AgentSession, signal: AbortSignal) => Promise<LoopBreakerSettings | null>);

export const DEFAULT_LOOP_BREAKER: LoopBreakerSettings = {
  sameInput: 3,
  idleRepeats: 5,
  bookkeepingTools: ['todo_write', 'TodoWrite'],
  similarity: 0.9,
  longThinkingChars: 20_000,
  overthinkRounds: 2,
  lowerEffortRounds: 2,
  churn: DEFAULT_CHURN,
  thoughtLoops: DEFAULT_THOUGHT_LOOP,
};

/** The cut thought loops that end a turn (the person is asked how to go on). */
export const MAX_THOUGHT_CUTS = 3;

/** The expected next action named in Plan mode, and in every other mode. */
export const PLAN_LOOP_ACTION = "You're in Plan mode: writing files is off. Put the change in submit_plan.";
export const WORK_LOOP_ACTION = 'Do the step: call the tool that makes the change, or say what blocks you.';
/** The tool a Plan-mode loop is held to. */
export const PLAN_TOOL = 'submit_plan';
const NOTE = '[Cuck Code loop check] ';
/** What a polling loop (a sleep command, reading a process again and again) is told instead of WORK_LOOP_ACTION. */
export const WAIT_LOOP_ACTION =
  'To wait for a background process, call wait_for_process once: it returns when the process exits or prints a ' +
  'line that matches `until`. For a subagent, wait_for_subagent. Do not sleep-poll.';
/** A call that polls: reading a process again, or a command that sleeps. */
const polls = (call: TrailingCall | undefined): boolean =>
  call !== undefined &&
  (call.name === 'read_process_output' ||
    ((call.name === 'run_command' || call.name === 'ssh' || call.name === 'run_on_machine') &&
      /\bsleep\b/.test(call.key)));

/** One call of the round, as the loop ran it. */
export interface RoundCall {
  readonly name: string;
  readonly input: unknown;
  readonly error: string | null;
  /** It changed something: a file, or the plan submitted. */
  readonly progress: boolean;
  readonly readOnly: boolean;
}

export interface RoundSeen {
  readonly mode: Mode;
  /** The person's chosen effort for the turn (null: the model's default). */
  readonly chosen: ModelEffort | null;
  readonly thinkingChars: number;
  /** The model's words in the round (absent: none), for the churn watch's repeated text. */
  readonly text?: string;
  readonly calls: readonly RoundCall[];
  /** Whether the next call can be held to `tool` (the port forces a tool choice and the tool is offered). */
  readonly canForce: (tool: string) => boolean;
}

export interface BreakerVerdict {
  /** Text for the next model request (with the round's results), or null. */
  readonly modelNote: string | null;
  /** Short system notes for the person, in order. */
  readonly personNotes: readonly string[];
  /** The turn ends here with this note to the person, or null. */
  readonly end: string | null;
}

const LABELS: Readonly<Record<ModelEffort, string>> = {
  none: 'None (no thinking)',
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  xhigh: 'Extra high',
  max: 'Max',
};
const label = (effort: ModelEffort | null): string => (effort === null ? 'the default' : LABELS[effort]);

/** One level down; the model's default counts as High. Null: already Low. */
export function stepDown(effort: ModelEffort | null): ModelEffort | null {
  // Never below low: the breaker lowers thinking, it never turns it off (none is only ever asked for).
  const at = MODEL_EFFORTS.indexOf(effort ?? 'high');
  return at <= MODEL_EFFORTS.indexOf('low') ? null : (MODEL_EFFORTS[at - 1] ?? null);
}

const plural = (n: number, one: string): string => `${String(n)} ${one}${n === 1 ? '' : 's'}`;

function whatRepeats(repeat: TrailingRepeat, settings: LoopBreakerSettings): string {
  return repeat.sameInput >= settings.sameInput
    ? `${repeat.name} was called ${String(repeat.sameInput)} times in a row with the same or nearly the same input`
    : `${repeat.name} was called ${String(repeat.idle)} times in a row and nothing changed`;
}

/** A call cut for a thought loop: where it repeated (its reasoning or its words) and what. */
export type CutThought = ThoughtLoop & { readonly in: 'thinking' | 'text' };

export interface LoopBreaker {
  /** The tool the next call is held to, or null. */
  forcedTool(): string | null;
  /** What a call's stream is watched for (null: not watched). */
  thoughtLoops(): ThoughtLoopSettings | null;
  /** A call was cut for a thought loop: the notes, the effort lowered, and the end on the MAX_THOUGHT_CUTS-th. */
  cutThought(chosen: ModelEffort | null, loop: CutThought): BreakerVerdict;
  /** The effort the next call asks for, given the person's. */
  effort(chosen: ModelEffort | null): ModelEffort | null;
  afterRound(round: RoundSeen): BreakerVerdict;
}

export function loopBreaker(settings: LoopBreakerSettings): LoopBreaker {
  const calls: TrailingCall[] = [];
  let stage: 'clear' | 'noted' | 'forced' = 'clear';
  const churn = churnWatch(settings.churn ?? DEFAULT_CHURN, settings.similarity);
  let overthought = 0;
  let lowered: { from: ModelEffort | null; to: ModelEffort; left: number; used: number } | null = null;
  let thoughtCuts = 0;

  const effortNotes = (round: RoundSeen, progress: boolean, notes: string[]): void => {
    if (lowered !== null) {
      lowered.used += 1;
      lowered.left -= 1;
      if (progress || lowered.left <= 0) {
        notes.push(
          `Effort lowered for ${plural(lowered.used, 'step')} to break a loop; back to ${label(lowered.from)} now.`,
        );
        lowered = null;
        overthought = 0;
      }
      return;
    }
    if (settings.overthinking === false) return;
    overthought = round.thinkingChars >= settings.longThinkingChars && !progress ? overthought + 1 : 0;
    if (overthought < settings.overthinkRounds) return;
    overthought = 0;
    const to = stepDown(round.chosen);
    if (to === null) return;
    lowered = { from: round.chosen, to, left: settings.lowerEffortRounds, used: 0 };
    notes.push(
      `Effort lowered from ${label(round.chosen)} to ${LABELS[to]} for up to ` +
        `${plural(settings.lowerEffortRounds, 'step')} to break a loop (long reasoning, nothing changed).`,
    );
  };

  return {
    forcedTool: () => (stage === 'forced' ? PLAN_TOOL : null),
    thoughtLoops: () => (settings.overthinking === false ? null : (settings.thoughtLoops ?? null)),
    cutThought(chosen, loop) {
      thoughtCuts += 1;
      const where = loop.in === 'thinking' ? 'reasoning' : 'reply';
      const what = `its ${where} repeated the same passage ${String(loop.times)} times in a row ("${blockExcerpt(loop.block)}")`;
      if (thoughtCuts >= MAX_THOUGHT_CUTS)
        return {
          modelNote: null,
          personNotes: [],
          end:
            `Stopped a thought loop: ${what}; it was cut ${String(thoughtCuts)} times this turn. Send a message to carry on: ` +
            'say what to do next, or what is in its way.',
        };
      const personNotes = [`Cut a thought loop: ${what}. The agent was told and carried on.`];
      if (lowered === null) {
        const to = stepDown(chosen);
        if (to !== null) {
          lowered = { from: chosen, to, left: settings.lowerEffortRounds, used: 0 };
          overthought = 0;
          personNotes.push(
            `Effort lowered from ${label(chosen)} to ${LABELS[to]} for up to ` +
              `${plural(settings.lowerEffortRounds, 'step')} to break a loop (the same passage over and over).`,
          );
        }
      }
      return {
        modelNote:
          `${NOTE}Your ${where} was cut: it repeated the same passage ${String(loop.times)} times in a row ` +
          `("${blockExcerpt(loop.block)}"). Do not go over it again. Take the next concrete step: call the tool that ` +
          'does it, or give your answer.',
        personNotes,
        end: null,
      };
    },
    effort: (chosen) => (lowered === null ? chosen : lowered.to),
    afterRound(round) {
      const personNotes: string[] = [];
      const progress = round.calls.some((call) => call.progress);
      effortNotes(round, progress, personNotes);
      // A round with no call (an answer cut at its output limit) only counts for overthinking.
      if (round.calls.length === 0 || settings.repeats === false) return { modelNote: null, personNotes, end: null };
      for (const call of round.calls) {
        calls.push({
          name: call.name,
          key: stableKey(call.input),
          error: call.error,
          progress: call.progress,
          bookkeeping: settings.bookkeepingTools.includes(call.name),
          near: settings.bookkeepingTools.includes(call.name),
        });
      }
      if (calls.length > 50) calls.splice(0, calls.length - 50);
      // Every round feeds the churn watch; it ends the turn only where no repeat in a row is being handled already.
      const churned = churn.afterRound(round.text ?? '', round.calls);
      const next = round.mode === 'plan' ? PLAN_LOOP_ACTION : WORK_LOOP_ACTION;
      if (stage === 'forced') {
        stage = 'clear';
        if (!round.calls.some((call) => call.name === PLAN_TOOL)) {
          return {
            modelNote: null,
            personNotes,
            end:
              'Stopped a loop: the agent was held to submit_plan for one step and still did not submit a plan. In ' +
              'Plan mode the way on is the plan: ask it for one, or switch to a mode that may write.',
          };
        }
      }
      const repeat = trailingRepeat(calls, settings.similarity);
      const looping =
        repeat !== null && (repeat.sameInput >= settings.sameInput || repeat.idle >= settings.idleRepeats);
      if (!looping) {
        stage = 'clear';
        if (churned === null) return { modelNote: null, personNotes, end: null };
        return {
          modelNote: null,
          personNotes,
          end:
            `Paused a loop: in this turn the agent ${churned}. Say how to go on: what to do next, or what is in its ` +
            (round.mode === 'plan'
              ? 'way (in Plan mode the way on is the plan: approve it, ask for a change, or switch to a mode that may write).'
              : 'way.'),
        };
      }
      const what = whatRepeats(repeat, settings);
      if (stage === 'clear') {
        stage = 'noted';
        const action = round.mode !== 'plan' && polls(calls.at(-1)) ? WAIT_LOOP_ACTION : next;
        return { modelNote: `${NOTE}${what}. ${action}`, personNotes, end: null };
      }
      if (round.mode === 'plan' && round.canForce(PLAN_TOOL)) {
        stage = 'forced';
        personNotes.push(`Loop: ${what}; its next step is held to submit_plan.`);
        return {
          modelNote: `${NOTE}${what}, after a note. ${next} Your next step must call ${PLAN_TOOL}.`,
          personNotes,
          end: null,
        };
      }
      stage = 'clear';
      return {
        modelNote: null,
        personNotes,
        end:
          `Stopped a loop: ${what}, and a note asking it to move on did not help. ` +
          (round.mode === 'plan'
            ? 'In Plan mode the way on is the plan (submit_plan): ask it for one, or switch to a mode that may write.'
            : 'Send a message to carry on: say what to do next, or what is in its way.'),
      };
    },
  };
}

/** The breaker of one turn: none without settings, or when the turn's settings turn both halves off. */
export async function breakerForTurn(
  source: LoopBreakerSource | undefined,
  session: AgentSession,
  signal: AbortSignal,
): Promise<LoopBreaker | null> {
  const settings = typeof source === 'function' ? await source(session, signal) : (source ?? null);
  if (settings === null || (settings.repeats === false && settings.overthinking === false)) return null;
  return loopBreaker(settings);
}
