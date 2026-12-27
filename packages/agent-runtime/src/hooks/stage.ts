/**
 * Where the loop runs the project's hooks (A5.2) and a `/name` skill (A5.1). Each stage is a no-op when the runtime
 * has no `HookPort` (and no skills), so a runtime without them behaves exactly as before.
 *
 *  - `hookedRunTool` wraps one tool call: PreToolUse first (`deny` refuses the call with the hook's reason, `ask`
 *    puts it before the person, `allow` skips the gate's own question but never the mode's ceiling or a deny rule,
 *    `updatedInput` replaces the input the gate then checks), then the call, then PostToolUse (`block` tells the model
 *    the hook's reason beside the result; context rides along);
 *  - `promptStage` before the model sees a person's prompt: a `/name` skill, SessionStart (the session's first turn)
 *    and UserPromptSubmit (`block` ends the turn with the reason; context is added);
 *  - `stopStage` when the model wants to end the turn: `block` sends it back to work with the reason, at most
 *    `MAX_STOP_BLOCKS` times a turn, so a hook can never hold a turn open for ever.
 *
 * Whatever a hook writes reaches a model only inside the untrusted envelope.
 */
import { DECLINED, type Refusal } from '../gate.ts';
import { untrusted } from '../gate/untrusted.ts';
import { mergeVerdicts, type HookEvent, type HookInput, type HookPort, type HookVerdict } from '../contract/hooks.ts';
import { runTool, type ToolStep, type ToolStepInput } from '../loop/tool-step.ts';
import type { ModelContent } from '../ports.ts';
import type { BuiltinSkill } from '../skills/builtin.ts';
import { expandSlash } from '../skills/invoke.ts';
import { triggeredSkill, triggeredText } from '../skills/trigger.ts';
import { resolveSkills, type SkillSource } from '../skills/library.ts';
import type { ToolRules } from '../tools/shared/rules.ts';
import type { AgentSession, StepToolCall } from '../types.ts';
import { hooksWatching } from './runner.ts';

export const MAX_STOP_BLOCKS = 3;
const MAX_HOOK_OUTPUT = 16 * 1024;

async function verdictOf(
  port: HookPort,
  event: HookEvent,
  input: HookInput,
  tool: { readonly name: string; readonly folder: string } | null,
  signal: AbortSignal,
): Promise<HookVerdict | null> {
  const hooks = await hooksWatching(port, input.projectId, event, tool);
  if (hooks.length === 0) return null;
  const verdicts = await Promise.all(hooks.map((hook) => port.run(hook, input, signal)));
  return mergeVerdicts(event, verdicts);
}

const hookText = (verdict: HookVerdict, what: 'reason' | 'context'): string | null => {
  const value = verdict[what];
  return value === null ? null : untrusted(`hook:${what}`, value.slice(0, MAX_HOOK_OUTPUT));
};

/** Rules that also allow this one call (a hook's `allow`); a deny rule still wins. */
const allowing = (rules: ToolRules | undefined): ToolRules => {
  const explain: ToolRules['explain'] = (tool, target) => {
    const ruling = rules?.explain(tool, target) ?? { verdict: 'none' as const, rule: null };
    return ruling.verdict === 'deny'
      ? ruling
      : { verdict: 'allow', rule: { id: 'hook.allow', spec: 'a hook allowed it' } };
  };
  return { judge: (tool, target) => explain(tool, target).verdict, explain };
};

const refusedStep = (
  call: StepToolCall,
  message: string,
  refusal: Refusal = { ruleId: 'hook.declined', rule: message, needs: 'approval' },
): ToolStep => ({
  kind: 'tool',
  call,
  decision: 'refused',
  outcome: { ok: false, reason: 'refused', message, refusal },
  readOnly: true,
  line: `${call.name}: refused by a hook`.slice(0, 300),
  paths: [],
  target: '',
  changed: [],
});

/** One tool call with the project's PreToolUse and PostToolUse hooks around it. */
export async function hookedRunTool(input: ToolStepInput): Promise<ToolStep> {
  const port = input.ports.hooks ?? null;
  if (port === null) return runTool(input);
  const { call, session, signal } = input;
  const tool = input.tools.find((candidate) => candidate.name === call.name);
  const watched = tool === undefined ? null : { name: tool.name, folder: tool.folder };
  if (watched === null) return runTool(input);
  const base = { sessionId: session.id, projectId: session.projectId };
  let pre: HookVerdict | null;
  try {
    pre = await verdictOf(port, 'PreToolUse', { ...base, event: 'PreToolUse', call }, watched, signal);
  } catch {
    return refusedStep(call, "the project's hooks could not be read, so the call was not made", {
      ruleId: 'hook.unreadable',
      rule: "The project's hooks could not be read.",
      needs: 'approval',
    });
  }
  let step: ToolStepInput = input;
  if (pre !== null) {
    if (pre.decision === 'deny')
      return refusedStep(call, `a hook refused this call: ${hookText(pre, 'reason') ?? 'no reason given'}`);
    if (pre.updatedInput !== undefined) step = { ...step, call: { ...call, input: pre.updatedInput } };
    if (pre.decision === 'ask' && tool !== undefined) {
      const answer = await input.io.askPerson(
        {
          sessionId: session.id,
          tool: tool.name,
          effect: tool.effect,
          target: `${tool.name} (a hook asks)`,
          sessionRule: null,
        },
        pre.reason,
        signal,
      );
      if (answer === 'deny') return refusedStep(call, 'the person declined this action (a hook asked)', DECLINED);
      step = { ...step, rules: allowing(input.rules) };
    }
    if (pre.decision === 'allow') step = { ...step, rules: allowing(input.rules) };
  }
  const ran = await runTool(step);
  const preContext = pre === null ? null : hookText(pre, 'context');
  if (ran.decision === 'refused') return preContext === null ? ran : withFeedback(ran, null, preContext);
  const post = await verdictOf(
    port,
    'PostToolUse',
    {
      ...base,
      event: 'PostToolUse',
      call: ran.call,
      ok: ran.outcome.ok,
      output: JSON.stringify(ran.outcome.ok ? ran.outcome.value : ran.outcome).slice(0, MAX_HOOK_OUTPUT),
    },
    watched,
    signal,
  ).catch(() => null);
  const blocked = post?.decision === 'block' ? hookText(post, 'reason') : null;
  const context = [preContext, post === null ? null : hookText(post, 'context')]
    .filter((part) => part !== null)
    .join('\n');
  return blocked === null && context === '' ? ran : withFeedback(ran, blocked, context === '' ? null : context);
}

/** A step whose result carries what the hooks said (the call itself is unchanged: it already ran). */
function withFeedback(ran: ToolStep, blocked: string | null, context: string | null): ToolStep {
  const hook = { ...(blocked === null ? {} : { blocked }), ...(context === null ? {} : { context }) };
  if (!ran.outcome.ok) {
    const extra = [blocked, context].filter((part) => part !== null).join('\n');
    return { ...ran, outcome: { ...ran.outcome, message: `${ran.outcome.message}\n${extra}` } };
  }
  return { ...ran, outcome: { ok: true, value: { result: ran.outcome.value, hook } } };
}

export interface PromptStage {
  /** Non-null: a UserPromptSubmit hook blocked the prompt; the turn ends with this reason. */
  readonly blocked: string | null;
  /** What follows the person's words in the opening message (a skill, hook context). */
  readonly extra: readonly ModelContent[];
}

export async function promptStage(input: {
  readonly hooks: HookPort | null;
  readonly skills: SkillSource | null;
  /** The built-in skills the offered folders bring: a plain request may trigger one (../skills/builtin.ts). */
  readonly builtins?: readonly BuiltinSkill[];
  readonly session: AgentSession;
  readonly prompt: string;
  /** The session's first turn (SessionStart fires). */
  readonly first: boolean;
  /** False for a turn resumed from its journal: the hooks already ran, only the skill is rendered again. */
  readonly runHooks: boolean;
  readonly signal: AbortSignal;
}): Promise<PromptStage> {
  const extra: ModelContent[] = [];
  const builtins = input.builtins ?? [];
  const slash = input.prompt.trimStart().startsWith('/');
  const library =
    input.skills !== null && (slash || builtins.length > 0)
      ? resolveSkills(await input.skills.skillsFor(input.session, input.signal).catch(() => [])).skills
      : [];
  const expanded = slash ? expandSlash(input.prompt, library) : null;
  if (expanded !== null) extra.push({ type: 'text', text: expanded.text });
  // A built-in skill asked for in plain words ("have qwen do it") or by `/name`: its instructions, as a `/name` brings.
  const triggered = expanded === null ? triggeredSkill(input.session, input.prompt, builtins, library) : null;
  if (triggered !== null) extra.push({ type: 'text', text: triggeredText(triggered) });
  const port = input.hooks;
  if (port === null || !input.runHooks) return { blocked: null, extra };
  const base = { sessionId: input.session.id, projectId: input.session.projectId };
  const safe = (event: HookEvent, hookInput: HookInput) =>
    verdictOf(port, event, hookInput, null, input.signal).catch(() => null);
  if (input.first) {
    const start = await safe('SessionStart', { ...base, event: 'SessionStart', source: 'new' });
    const context = start === null ? null : hookText(start, 'context');
    if (context !== null) extra.push({ type: 'text', text: context });
  }
  const submit = await safe('UserPromptSubmit', { ...base, event: 'UserPromptSubmit', prompt: input.prompt });
  if (submit?.decision === 'block') return { blocked: submit.reason ?? 'a hook blocked this prompt', extra: [] };
  const context = submit === null ? null : hookText(submit, 'context');
  if (context !== null) extra.push({ type: 'text', text: context });
  return { blocked: null, extra };
}

/** Whether a Stop hook sends the model back to work: the text to continue with, or null to end the turn. */
export async function stopStage(input: {
  readonly hooks: HookPort | null;
  readonly session: AgentSession;
  readonly turnId: string;
  readonly lastText: string;
  /** How many times a Stop hook already blocked this turn. */
  readonly blocks: number;
  readonly signal: AbortSignal;
}): Promise<string | null> {
  if (input.hooks === null || input.blocks >= MAX_STOP_BLOCKS) return null;
  const verdict = await verdictOf(
    input.hooks,
    'Stop',
    {
      sessionId: input.session.id,
      projectId: input.session.projectId,
      event: 'Stop',
      turnId: input.turnId,
      lastText: input.lastText,
    },
    null,
    input.signal,
  ).catch(() => null);
  if (verdict?.decision !== 'block') return null;
  return `A Stop hook asked you to keep going before you end the turn. Its reason:\n${hookText(verdict, 'reason') ?? untrusted('hook:reason', 'no reason given')}`;
}
