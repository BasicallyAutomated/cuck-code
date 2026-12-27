/**
 * The `checks` tool folder (A2b.16): `get_check_budget`, the project's check budget for the model. It answers the
 * preset, each extra check's switch and where it was set, what each check measurably cost here (an unpriced kind is
 * named, never 0), the suggestions waiting for a person, and, for a session, the plan of each of its tasks with why.
 * Read-only: changing a switch or accepting a suggestion is a person's act, on the Checks panel. Over the host's
 * budget (server/features/check-budget), attached as `CHECK_BUDGET`.
 */
import { hostExtension, hostExtensionOf } from '../tools/agents/extension.ts';
import { f, object } from '../tools/shared/schema.ts';
import { defineTool, defineToolSet, type AgentToolResult } from '../tools/types.ts';
import type { CheckKind } from './kinds.ts';
import type { CheckPreset, CheckSwitch } from './presets.ts';

export interface CheckBudgetToolView {
  readonly preset: CheckPreset;
  readonly presetFrom: string;
  readonly switches: readonly { readonly kind: CheckKind; readonly value: CheckSwitch; readonly from: string }[];
  readonly spend: readonly {
    readonly kind: CheckKind;
    readonly calls: number;
    /** Null when no call had a price: unknown, not free. */
    readonly costUsd: number | null;
    readonly unpriced: readonly string[];
    readonly runs: number;
    readonly caught: number;
  }[];
  readonly suggestions: readonly { readonly kind: CheckKind; readonly runs: number }[];
  /** This session's task plans (the crew card's lines); empty without a session. */
  readonly plans: readonly { readonly taskId: string; readonly summary: string }[];
  readonly windowDays: number;
}

export interface CheckBudgetToolPort {
  view(projectId: string, sessionId: string): Promise<CheckBudgetToolView>;
}

export const CHECK_BUDGET = hostExtension<CheckBudgetToolPort>('check-budget');

const input = object({
  session: f.boolean('Include this session’s task plans (default true).').optional(),
});

export const toolset = defineToolSet('checks', (context) => {
  const port = hostExtensionOf(context.ports, CHECK_BUDGET);
  if (port === null) return [];
  return [
    defineTool({
      name: 'get_check_budget',
      description:
        'This project’s check budget: the preset (Full, Balanced or Conservative) and where it was set (project, session or workflow), each extra AI check’s switch (on, by risk, off: reviewer, verifier depth, mutation testing, review by the next model, plan critic, research, supervisor sweeps), what each check cost here over the window (a null cost is UNKNOWN, with the unpriced models named, never free), how often each ran and caught something, the checks suggested off (they stay on until a person accepts), and this session’s task plans with why each check runs or is skipped. Checks a push, a deploy, Full access or a line’s proof requires always run. Read-only: it cannot change a switch.',
      input: input.schema,
      inputJsonSchema: input.json,
      readOnly: true,
      effect: 'memory',
      tier: 1,
      target: () => 'check budget',
      async execute(run, args): Promise<AgentToolResult<CheckBudgetToolView>> {
        try {
          const view = await port.view(run.session.projectId, run.session.id);
          return { ok: true, value: args.session === false ? { ...view, plans: [] } : view };
        } catch (error) {
          return {
            ok: false,
            reason: 'failed',
            message: error instanceof Error ? error.message : 'The check budget could not be read.',
          };
        }
      },
    }),
  ];
});
