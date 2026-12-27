/**
 * Harnesses (A4g.4; DESIGN § Loops, custom harnesses and agent-designed workflows › Custom harnesses per project): the
 * agent's whole operating setup for one KIND of work — "fix a failing test", "add an endpoint", "migrate a file". A
 * project holds several; a task picks one, and the harness then decides, whatever the task asked for:
 *
 *  - its instructions and roles (prepended to the task's own);
 *  - which tools it has (an allow-list, then a deny-list: DENY wins) and which tiers its model steps may use;
 *  - its default mode, and the most a task may ask for (a task asking for more gets the ceiling);
 *  - its hooks and verifier steps, its loop policy (most rounds, the convergence rule);
 *  - its budget (the smaller of the task's and the harness's), and the definition of done it must pass.
 *
 * The agent may PROPOSE a new harness or a change; a proposal is never used until a person accepts it (the server's
 * rule, server/features/harnesses). Pure here: no I/O.
 */
import type { Tier } from '@cuckcode/model-routing';
import { MODES, type Mode } from '../types.ts';

export const HARNESS_TIERS = ['fast', 'standard', 'strong', 'frontier'] as const satisfies readonly Tier[];
export const CONVERGENCE_RULES = ['two-quiet', 'score'] as const;
export type ConvergenceRule = (typeof CONVERGENCE_RULES)[number];

export interface HarnessRole {
  readonly name: string;
  readonly instructions: string;
}

export interface HarnessBudget {
  readonly maxCostUsd: number | null;
  readonly maxWallMinutes: number | null;
  /** Agent (model) steps one task or one workflow run may take. */
  readonly maxAgentSteps: number | null;
  readonly maxFrontierSteps: number;
}

export interface HarnessSpec {
  readonly instructions: string;
  readonly roles: readonly HarnessRole[];
  /** Tool names or prefixes ending in `*` (`fs.*`); `allow` null: every tool the host has. */
  readonly tools: { readonly allow: readonly string[] | null; readonly deny: readonly string[] };
  readonly tiers: { readonly allowed: readonly Tier[]; readonly default: Tier };
  readonly mode: { readonly default: Mode; readonly max: Mode };
  /** The project's hooks (their ids) this kind of work runs. */
  readonly hooks: readonly string[];
  /** Commands the verifier runs before the task may finish. */
  readonly verifier: readonly { readonly id: string; readonly command: string }[];
  readonly loop: { readonly maxRounds: number; readonly convergence: ConvergenceRule };
  readonly budget: HarnessBudget;
  /** The definition of done: the project's (its version, or null for the current one) and any extra criteria. */
  readonly done: { readonly definitionVersion: number | null; readonly criteria: readonly string[] };
}

/** What a task asked for before its harness applies. */
export interface TaskRequest {
  readonly tools: readonly string[];
  readonly mode: Mode | null;
  readonly tier: Tier | null;
  readonly maxCostUsd: number | null;
  readonly maxWallMinutes: number | null;
}

/** The task's setup once its harness applied. */
export interface TaskSetup {
  readonly instructions: string;
  readonly tools: readonly string[];
  /** Tools the task asked for that the harness does not give it. */
  readonly withheld: readonly string[];
  readonly mode: Mode;
  /** The task asked for a mode above the harness's ceiling and got the ceiling. */
  readonly modeLowered: boolean;
  readonly tier: Tier;
  readonly allowedTiers: readonly Tier[];
  readonly budget: HarnessBudget;
  readonly hooks: readonly string[];
  readonly verifier: HarnessSpec['verifier'];
  readonly loop: HarnessSpec['loop'];
  readonly done: HarnessSpec['done'];
}

export const MAX_LOOP_ROUNDS_HARNESS = 100;

const rank = (mode: Mode): number => MODES.indexOf(mode);
const matches = (pattern: string, name: string): boolean =>
  pattern.endsWith('*') ? name.startsWith(pattern.slice(0, -1)) : pattern === name;

/** Whether the harness gives the task this tool (DENY wins over the allow-list). */
export const toolAllowed = (spec: HarnessSpec, tool: string): boolean =>
  !spec.tools.deny.some((pattern) => matches(pattern, tool)) &&
  (spec.tools.allow === null || spec.tools.allow.some((pattern) => matches(pattern, tool)));

const smaller = (a: number | null, b: number | null): number | null =>
  a === null ? b : b === null ? a : Math.min(a, b);

/** The task's setup under its harness. */
export function taskSetup(spec: HarnessSpec, request: TaskRequest): TaskSetup {
  const tools = request.tools.filter((tool) => toolAllowed(spec, tool));
  const wanted = request.mode ?? spec.mode.default;
  const modeLowered = rank(wanted) > rank(spec.mode.max);
  const tier = request.tier !== null && spec.tiers.allowed.includes(request.tier) ? request.tier : spec.tiers.default;
  const roles = spec.roles.map((role) => `${role.name}: ${role.instructions}`);
  return {
    instructions: [spec.instructions, ...roles].filter((part) => part.trim() !== '').join('\n\n'),
    tools,
    withheld: request.tools.filter((tool) => !tools.includes(tool)),
    mode: modeLowered ? spec.mode.max : wanted,
    modeLowered,
    tier,
    allowedTiers: spec.tiers.allowed,
    budget: {
      ...spec.budget,
      maxCostUsd: smaller(spec.budget.maxCostUsd, request.maxCostUsd),
      maxWallMinutes: smaller(spec.budget.maxWallMinutes, request.maxWallMinutes),
    },
    hooks: spec.hooks,
    verifier: spec.verifier,
    loop: spec.loop,
    done: spec.done,
  };
}

/** A workflow run's limits under the harness (the runner's RunLimits, plus its Frontier cap). */
export function workflowLimits(spec: HarnessSpec): {
  readonly allowedTiers: readonly Tier[];
  readonly loopCeiling: number;
  readonly maxAgentSteps: number | null;
  readonly frontierCap: number;
} {
  return {
    allowedTiers: spec.tiers.allowed,
    loopCeiling: spec.loop.maxRounds,
    maxAgentSteps: spec.budget.maxAgentSteps,
    frontierCap: spec.budget.maxFrontierSteps,
  };
}

/** Why a spec is not a harness, or null. */
export function harnessProblem(spec: HarnessSpec): string | null {
  if (spec.tiers.allowed.length === 0) return 'a harness allows at least one tier';
  if (!spec.tiers.allowed.includes(spec.tiers.default)) return 'the default tier is one the harness allows';
  if (rank(spec.mode.default) > rank(spec.mode.max)) return 'the default mode is at or below the harness’s ceiling';
  if (
    !Number.isInteger(spec.loop.maxRounds) ||
    spec.loop.maxRounds < 1 ||
    spec.loop.maxRounds > MAX_LOOP_ROUNDS_HARNESS
  )
    return `a loop policy allows 1 to ${String(MAX_LOOP_ROUNDS_HARNESS)} rounds`;
  if (spec.budget.maxFrontierSteps < 0) return 'the Frontier budget is zero or more';
  if (spec.tiers.allowed.includes('frontier') && spec.budget.maxFrontierSteps === 0)
    return 'a harness that allows Frontier gives it a budget above zero';
  return null;
}
