/**
 * Where the turn loop (../loop.ts) meets the quality seams (./ports.ts): each helper asks a seam only while its switch
 * is on, and with every switch off returns what the loop would have had without it (the same array, no step, no
 * message), so the loop is exactly as before round two. Kept out of the loop so the loop's own diff stays a few calls.
 */
import type { ToolStep } from '../loop/tool-step.ts';
import type { ModelContent, ModelMessage, RuntimePorts } from '../ports.ts';
import type { AgentSession, StepToolCall } from '../types.ts';
import {
  earlierTurnSummary,
  summariseTurnSpan,
  TURN_SUMMARY_PREFIX,
  turnCompactCut,
  turnNeedsCompaction,
  withTurnSummary,
} from '../compaction/turn.ts';
import {
  MAX_QUALITY_RETURNS,
  qualityRefusal,
  type ContextShapeInput,
  type FileStateEvent,
  type MaskCall,
  type PreToolCall,
  type PreToolVerdict,
  type QualityHooks,
  type StopGateInput,
} from './ports.ts';
import type { QualitySwitches } from './switches.ts';

/**
 * The pre-tool seams in the order they are asked: the syntax gate, then test protection. Test protection also carries
 * reproduction-first's edit hold (lane TESTS), so it is asked while either switch is on, with the switches in the call.
 */
export async function holdBeforeTool(
  hooks: QualityHooks,
  switches: QualitySwitches,
  call: PreToolCall,
): Promise<Extract<PreToolVerdict, { allow: false }> | null> {
  const seams = [
    switches.syntaxGate ? hooks.syntaxGate : null,
    switches.testProtect || switches.reproFirst ? hooks.testProtect : null,
  ];
  const asked: PreToolCall = { ...call, switches };
  for (const seam of seams) {
    if (seam === null) continue;
    // A seam that cannot answer lets the call through: it is a check on the edit, never the edit's only way to run.
    const verdict = await seam.check(asked).catch((): PreToolVerdict => ({ allow: true }));
    if (!verdict.allow) return verdict;
  }
  return null;
}

/** The step a held call becomes: refused, under the seam's rule, and never run. */
export function heldStep(call: StepToolCall, held: Extract<PreToolVerdict, { allow: false }>): ToolStep {
  return {
    kind: 'tool',
    call,
    decision: 'refused',
    outcome: {
      ok: false,
      reason: 'refused',
      message: held.message,
      refusal: qualityRefusal(held.ruleId, held.message),
    },
    readOnly: true,
    line: `${call.name}: refused (${held.ruleId})`.slice(0, 300),
    paths: [],
    target: '',
    changed: [],
  };
}

export type StopAnswer =
  | { readonly kind: 'pass' }
  /** Send the model back with `message` (one more return; the loop counts them). */
  | { readonly kind: 'return'; readonly check: string; readonly message: string }
  /** End the turn as not done: the cap was reached, or a gate could not run. */
  | { readonly kind: 'halt'; readonly check: string };

const PASSED: StopAnswer = { kind: 'pass' };

/** The stop gates whose switches are on, in the bundle's order; the first `return` wins. */
export async function askStopGates(
  hooks: QualityHooks,
  switches: QualitySwitches,
  input: StopGateInput,
): Promise<StopAnswer> {
  for (const gate of hooks.stopGates) {
    if (!switches[gate.switch]) continue;
    let verdict;
    try {
      verdict = await gate.atStop(input);
    } catch (error) {
      // Never "done" on a check that did not run.
      const why = error instanceof Error ? error.message : 'it failed';
      return { kind: 'halt', check: `the ${gate.id} check could not run (${why})` };
    }
    if (verdict.verdict === 'pass') continue;
    if (verdict.verdict === 'halt') return { kind: 'halt', check: verdict.check };
    if (input.returns >= MAX_QUALITY_RETURNS) return { kind: 'halt', check: verdict.check };
    return { kind: 'return', check: verdict.check, message: verdict.message };
  }
  return PASSED;
}

/** Feeds one finished step to the file-state ledger (switch `fileStateLedger`); a failing ledger never fails a step. */
export async function recordFileState(
  hooks: QualityHooks,
  switches: QualitySwitches,
  event: FileStateEvent,
): Promise<void> {
  if (!switches.fileStateLedger) return;
  await hooks.fileState.record(event).catch(() => undefined);
}

/**
 * What one model call is sent: the history masked (`masking`) and the recitation trailer after its last message
 * (`recitation`). Both off: `messages` itself. The saved history is never changed.
 */
/**
 * Compaction inside a turn (../compaction/turn.ts), under the `masking` switch: when what this call would SEND (after
 * masking) passes `TURN_COMPACT_SHARE` of its model's window, the turn's older rounds are summarised into its opening
 * and `messages` is rewritten in place. False when nothing was done (under the line, too few rounds, no summary).
 */
export async function compactTurnRound(
  hooks: QualityHooks,
  switches: QualitySwitches,
  ports: Pick<RuntimePorts, 'model'>,
  session: AgentSession,
  messages: ModelMessage[],
  turnStart: number,
  call: MaskCall,
  signal: AbortSignal,
  /** Called once the summary is going to be written (the page shows "summarising…" while it is). */
  onSummarise: () => void = () => undefined,
  /** Real tokens per estimated token, measured on the turn's last call (../compaction/turn.ts › tokenRatio). */
  ratio = 1,
): Promise<boolean> {
  if (!switches.masking || hooks.context.windowOf === undefined) return false;
  const window = hooks.context.windowOf(call.modelId);
  if (!turnNeedsCompaction(hooks.context.mask(messages, call), call.fixedChars, window, ratio)) return false;
  const cut = turnCompactCut(messages, turnStart);
  if (cut === null) return false;
  const opening = messages[turnStart];
  onSummarise();
  const goal = (opening?.content ?? [])
    .flatMap((part) => (part.type === 'text' && !part.text.startsWith(TURN_SUMMARY_PREFIX) ? [part.text] : []))
    .join('\n');
  const summary = await summariseTurnSpan(
    ports,
    session,
    goal,
    earlierTurnSummary(opening),
    messages.slice(turnStart + 1, cut),
    signal,
  );
  if (summary === null) return false;
  messages.splice(0, messages.length, ...withTurnSummary(messages, turnStart, cut, summary));
  return true;
}

export async function shapeRound(
  hooks: QualityHooks,
  switches: QualitySwitches,
  messages: readonly ModelMessage[],
  input: ContextShapeInput,
  /** The call's model and fixed size (HW §4: masking waits for a share of its window); absent: by count alone. */
  call?: MaskCall,
): Promise<readonly ModelMessage[]> {
  if (!switches.masking && !switches.recitation) return messages;
  const masked = switches.masking ? hooks.context.mask(messages, call) : messages;
  const trailer = switches.recitation ? await hooks.context.trailer(input).catch(() => null) : null;
  if (trailer === null || trailer === '') return masked;
  const text: ModelContent = { type: 'text', text: trailer };
  const last = masked.at(-1);
  if (last?.role !== 'user') return [...masked, { role: 'user', content: [text] }];
  return [...masked.slice(0, -1), { role: 'user', content: [...last.content, text] }];
}
