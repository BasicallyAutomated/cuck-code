/**
 * The request fields that carry `ModelRequest.effort` to a vendor (the knob each model honours is one table:
 * packages/model-routing/src/effort.ts). A model with no knob gets nothing: effort is a request, not an obligation.
 */
import { effortKnob, type VendorKind } from '@cuckcode/model-routing';
import type { ModelRequest } from './types.ts';

type Effort = NonNullable<ModelRequest['effort']>;

/** A level a three-level vendor knob takes: `xhigh` and `max` are the top of those (`high`). */
const threeLevel = (effort: Effort): 'low' | 'medium' | 'high' =>
  effort === 'max' || effort === 'xhigh' ? 'high' : effort === 'none' ? 'low' : effort;

/**
 * The level a thinking-on template is sent. Qwen's newer templates (Qwen3.8) read `xhigh` (their default: "think
 * carefully"), `medium` (no instruction at all: the model's own long thinking) and `low` ("keep your thinking brief"),
 * so a Cuck Code level runs one rung lower there and medium really is shorter (2026-11-29): low and medium → `low` (low under a far smaller ceiling), high → `medium`, xhigh and max → `xhigh`. None
 * turns thinking off (openAiEffortFields). Older Qwen templates read only `enable_thinking` and ignore the level. Other families keep the
 * three-level reading (gpt-oss: low, medium, high).
 */
function templateLevel(model: string, effort: Exclude<Effort, 'none'>): string {
  if (!/qwen/i.test(bareName(model))) return threeLevel(effort);
  if (effort === 'low' || effort === 'medium') return 'low';
  // Qwen4's template has no `medium` (it raises "Unexpected reasoning effort"): its levels are off, low, high, xhigh.
  if (effort === 'high') return isQwen4(model) ? 'high' : 'medium';
  return 'xhigh';
}

const bareName = (model: string): string => model.slice(model.lastIndexOf('/') + 1);

/** Qwen4 (the GPU fleet's qwen4-35b-a3b modes): its template refuses a level it does not list. */
const isQwen4 = (model: string): boolean => /^qwen-?4/i.test(bareName(model));

/**
 * `output_config` for an Anthropic Messages call, or nothing. A level a model lacks runs as the nearest one below it,
 * as Claude Code does: Opus 4.5 takes low–high only, Opus 4.6 and Sonnet 4.6 have no `xhigh` (it runs as `high`);
 * Fable, Mythos, the 5 family and Opus 4.7/4.8 take all five.
 */
export function anthropicEffortFields(model: string, effort: ModelRequest['effort']): Record<string, unknown> {
  if (effort === undefined || effortKnob('anthropic', model) !== 'anthropic-effort') return {};
  if (model.startsWith('claude-opus-4-5')) return { output_config: { effort: threeLevel(effort) } };
  const noXhigh = /^claude-(opus|sonnet)-4-6/.test(model);
  // Claude has no thinking-off level: none is its lowest.
  const level = effort === 'none' ? 'low' : effort;
  return { output_config: { effort: noXhigh && level === 'xhigh' ? 'high' : level } };
}

/**
 * A safety ceiling on a local model's thinking, by effort: llama.cpp's server ends the thinking at
 * `thinking_budget_tokens` (b12653; vLLM ignores the field), first writing `reasoning_budget_message` into it so the
 * model wraps up and acts rather than being cut off silently. The ceiling is high on purpose (2026-11-29): it stops a runaway, never ordinary planning. The gentle nudge at medium
 * stays the template's own (templateLevel). Low is a small window; none turns thinking off;
 * max has no ceiling.
 */
export const LOCAL_THINKING_BUDGET: Readonly<Record<Exclude<Effort, 'none'>, number | null>> = {
  // A small window, for a step that needs a moment's thought (2026-12-11): well below medium's.
  low: 2_048,
  medium: 16_384,
  high: 16_384,
  xhigh: 32_768,
  max: null,
};

/** Written into the thinking when the ceiling is reached, in the model's own voice, before its end. */
export const LOCAL_THINKING_WRAP_UP =
  '\n\nI have thought about this at length. Time to decide on the best plan so far and act on it.\n';

function thinkingBudget(effort: Effort): Record<string, number | string> {
  if (effort === 'none') return {};
  const budget = LOCAL_THINKING_BUDGET[effort];
  return budget === null ? {} : { thinking_budget_tokens: budget, reasoning_budget_message: LOCAL_THINKING_WRAP_UP };
}

/** Chat Completions fields for an OpenAI-compatible provider: `vendor` is the kind its `id` is served as. */
export function openAiEffortFields(
  vendor: VendorKind,
  model: string,
  effort: ModelRequest['effort'],
): Record<string, unknown> {
  if (effort === undefined) return {};
  switch (effortKnob(vendor, model)) {
    case 'openai-reasoning-effort':
    case 'fireworks-reasoning-effort':
      return { reasoning_effort: threeLevel(effort) };
    case 'template-kwargs':
      // llama.cpp / vLLM: low turns thinking off for the templates that have the switch (Qwen, GLM, DeepSeek), and every
      // level is offered to the ones that read a level (gpt-oss). A template ignores a kwarg it does not use.
      return {
        chat_template_kwargs:
          effort === 'none'
            ? // Qwen4's template raises "Conflicting thinking settings" unless thinking off says `off`.
              { enable_thinking: false, reasoning_effort: isQwen4(model) ? 'off' : 'low' }
            : { enable_thinking: true, reasoning_effort: templateLevel(model, effort) },
        ...thinkingBudget(effort),
      };
    default:
      return {};
  }
}
