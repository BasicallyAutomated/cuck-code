/**
 * The model's way to start subagents and to wait for them (A2.6): `start_subagent` and `wait_for_subagent`, in the
 * `agents` folder beside the coordination tools (a host passes `subagentToolSet(directory)` as an extra tool set; the
 * code profile offers the folder).
 *
 * Starting one changes nothing by itself, so both tools are reads for the gate: every action the subagent then takes
 * passes its own gate, in a mode never above its parent's, within its budget. A tier above the router's needs a
 * reason (§ Choosing the model), and is refused without one.
 *
 * A worker a parent named (./worker.ts › `parentDecides`) is offered none of them: it does its brief, and only its
 * parent starts, follows up or escalates workers. Otherwise a cheap worker could start a Frontier one of its own, with
 * no reason and no parent deciding.
 */
import { TIERS, type FrontierBudget, type Tier } from '@cuckcode/model-routing';
import type { JsonSchema } from '../ports.ts';
import { MODEL_EFFORTS, type ModelEffort } from '../loop/request.ts';
import { defineTool, defineToolSet, type StandardSchemaV1, type ToolSet } from '../tools/types.ts';
import {
  MODES,
  SCHEMA_VENDOR,
  SUBAGENT_HARNESSES,
  SUBAGENT_ROLES,
  type AgentSession,
  type Mode,
  type SubagentHarness,
  type SubagentRole,
} from '../types.ts';
import type { Crew } from './crew.ts';
import type { LadderSpec } from './ladder.ts';
import type { CrewMember, SubagentOutcome, SubagentProgress } from './types.ts';
import { routeTask } from '../loop/tiers.ts';
import { PARENT_BY_REQUEST, PARENT_BY_REQUEST_SKILL } from './parent-protocol.ts';
import { ROLE_KIND } from './routing.ts';
import {
  admitNamedWorker,
  decideEscalation,
  DEFAULT_ESCALATION_FRONTIER,
  parentDecides,
  type ResolveWorkerModel,
  type WorkerSpend,
} from './worker.ts';
import type { ClaudeCodeChoice, ClaudeCodeEffort, EscalationRecord, WorkerModel } from '../types.ts';
import type { WorkerCatalogueModel } from './worker-match.ts';
import {
  CLAUDE_CODE_MODEL_WORDS,
  DEFAULT_MARK,
  defaultNote,
  defaultWorkerOf,
  harnessProperty,
  matchRefusal,
  usesProjectDefault,
} from './harness.ts';

interface Issues {
  readonly issues: readonly { readonly message: string; readonly path?: readonly string[] }[];
}
const issue = (message: string, field: string): Issues => ({ issues: [{ message, path: [field] }] });

function schema<T>(validate: (record: Readonly<Record<string, unknown>>) => { readonly value: T } | Issues) {
  return {
    '~standard': {
      version: 1,
      vendor: SCHEMA_VENDOR,
      validate(value: unknown) {
        if (typeof value !== 'object' || value === null) return { issues: [{ message: 'expected an object' }] };
        return validate(value as Readonly<Record<string, unknown>>);
      },
    },
  } as StandardSchemaV1<T>;
}

const text = (value: unknown, max: number): value is string =>
  typeof value === 'string' && value.trim() !== '' && value.length <= max;
const positive = (value: unknown): value is number => typeof value === 'number' && value > 0 && Number.isFinite(value);

export interface StartInput {
  readonly role: SubagentRole;
  readonly title: string;
  readonly task: string;
  readonly mode?: Mode;
  readonly maxCostUsd?: number;
  readonly maxSteps?: number;
  readonly tier?: { readonly tier: Tier; readonly reason: string };
  readonly lane?: { readonly laneId: string; readonly branch: string };
  /**
   * The ladder entry the agent asks for (A2.39): it runs in either routing mode (an id off the list is refused with
   * the nearest); only a closed entry is replaced, and the outcome's `substitute` then says so.
   */
  readonly entry?: string;
  /**
   * Parent by request (./worker.ts): the model this worker runs on, in the words the person or the parent used ("qwen
   * 3.8"), resolved against what the person's accounts and pools reach. The parent then decides after each round;
   * the ladder never climbs it. Offered only when the host passes a resolver (`WorkerTools`).
   */
  readonly model?: string;
  /**
   * How hard the worker thinks (2026-12-11): medium (the
   * default) for nearly all work, high to max for a hard problem, low a small window, none no thinking at all. With `model` (or
   * the project's default worker model); a Claude Code worker takes it as its effort. Absent: DEFAULT_WORKER_EFFORT.
   */
  readonly effort?: ModelEffort;
  /** Hands an earlier worker's task to this (stronger) one, with the reason recorded on its card. */
  readonly escalate?: { readonly fromSubagentId: string; readonly reason: string };
  /** Why this `model`: needed when it is above the tier the router gives the task (recorded on its card). */
  readonly reason?: string;
  /**
   * Another project the person can see (its id or name, from list_my_projects) to run the child in, under that
   * project's own folder, mode, instructions, memory and knowledge. The host resolves it; absent: your project.
   */
  readonly project?: string;
  /**
   * Run it as a Claude Code session on the project's Claude account, with this model and effort (the parent picks
   * them for the job), or on `account`: one of the Claude accounts the person already linked, by its name or id
   * (2026-12-07; the host resolves it, `ClaudeSubagents.named`). Offered only when the host passes `ClaudeSubagents`;
   * not with model, escalate, entry, tier, lane or project.
   */
  readonly claudeCode?: ClaudeCodeAsk;
  /**
   * Which agent runs it (./harness.ts): `cuck-code` this app's own agent (on `model`, else the project's default worker
   * model, else what the app picks), `claude-code` a Claude Code session on the project's Claude account (on `model`
   * when Claude Code takes it). Absent: the crew's default, as before.
   */
  readonly harness?: SubagentHarness;
}

/** `start_subagent`'s `claudeCode` as the parent writes it: the model, the effort and, optionally, a linked account. */
export type ClaudeCodeAsk = Omit<ClaudeCodeChoice, 'accountId'> & { readonly account?: string };

const CLAUDE_CODE_EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'] as const satisfies readonly ClaudeCodeEffort[];

const startInput = schema<StartInput>((r) => {
  if (!(SUBAGENT_ROLES as readonly unknown[]).includes(r['role'])) return issue('role: one of the roles', 'role');
  if (!text(r['title'], 80)) return issue('title: 1 to 80 characters', 'title');
  if (!text(r['task'], 20_000)) return issue('task: 1 to 20000 characters', 'task');
  const mode = r['mode'];
  if (mode !== undefined && !(MODES as readonly unknown[]).includes(mode))
    return issue('mode: one of the modes', 'mode');
  if (r['maxCostUsd'] !== undefined && !positive(r['maxCostUsd'])) return issue('maxCostUsd: above 0', 'maxCostUsd');
  const steps = r['maxSteps'];
  if (steps !== undefined && !(Number.isInteger(steps) && positive(steps)))
    return issue('maxSteps: 1 or more', 'maxSteps');
  const tier: unknown = r['tier'];
  if (tier !== undefined) {
    if (typeof tier !== 'object' || tier === null) return issue('tier: a tier and a reason', 'tier');
    const asked = tier as Readonly<Record<string, unknown>>;
    if (!(TIERS as readonly unknown[]).includes(asked['tier'])) return issue('tier.tier: one of the tiers', 'tier');
    if (!text(asked['reason'], 300)) return issue('tier.reason: a higher tier needs a reason', 'tier');
  }
  const lane = r['lane'] as Readonly<Record<string, unknown>> | undefined;
  if (lane !== undefined && (typeof lane !== 'object' || !text(lane['laneId'], 100) || !text(lane['branch'], 200)))
    return issue('lane: a laneId and a branch', 'lane');
  if (r['entry'] !== undefined && !(typeof r['entry'] === 'string' && /^[a-z0-9][a-z0-9-]{0,39}$/.test(r['entry'])))
    return issue('entry: a ladder entry id', 'entry');
  if (r['model'] !== undefined && !text(r['model'], 200)) return issue('model: 1 to 200 characters', 'model');
  if (r['reason'] !== undefined && !text(r['reason'], 500)) return issue('reason: 1 to 500 characters', 'reason');
  if (r['project'] !== undefined && !text(r['project'], 200)) return issue('project: 1 to 200 characters', 'project');
  if (r['project'] !== undefined && lane !== undefined)
    return issue('project: a child in another project takes no lane (a lane belongs to its own project)', 'project');
  const escalate = r['escalate'] as Readonly<Record<string, unknown>> | undefined;
  if (
    escalate !== undefined &&
    (typeof escalate !== 'object' || !text(escalate['fromSubagentId'], 200) || !text(escalate['reason'], 500))
  )
    return issue('escalate: the worker it takes over from, and a written reason', 'escalate');
  if (r['effort'] !== undefined && !(MODEL_EFFORTS as readonly unknown[]).includes(r['effort']))
    return issue('effort: none, low, medium, high, xhigh or max', 'effort');
  if (r['effort'] !== undefined && r['claudeCode'] !== undefined)
    return issue('effort: a Claude Code subagent takes its effort as claudeCode.effort', 'effort');
  const harness = r['harness'];
  if (harness !== undefined && !(SUBAGENT_HARNESSES as readonly unknown[]).includes(harness))
    return issue('harness: cuck-code (this app’s own agent) or claude-code (a Claude Code session)', 'harness');
  if (harness === 'cuck-code' && r['claudeCode'] !== undefined)
    return issue('harness: cuck-code runs it on this app’s own agent, so it takes no claudeCode', 'harness');
  if (harness === 'claude-code') {
    const clash = ['escalate', 'entry', 'tier', 'lane', 'project'].find((field) => r[field] !== undefined);
    if (clash !== undefined)
      return issue(`harness: a Claude Code subagent takes no ${clash} (it works in your folder)`, 'harness');
  }
  const claude: unknown = r['claudeCode'];
  if (claude !== undefined) {
    const asked = claude as Readonly<Record<string, unknown>> | null;
    if (typeof claude !== 'object' || asked === null || !text(asked['model'], 100))
      return issue('claudeCode: a model (opus, sonnet, haiku or a claude-… id) and an effort', 'claudeCode');
    if (!(CLAUDE_CODE_EFFORTS as readonly unknown[]).includes(asked['effort']))
      return issue('claudeCode.effort: low, medium, high or max', 'claudeCode');
    if (asked['account'] !== undefined && !text(asked['account'], 200))
      return issue(
        'claudeCode.account: the name or id of a Claude account you linked (1 to 200 characters)',
        'claudeCode',
      );
    const clash = ['model', 'escalate', 'entry', 'tier', 'lane', 'project'].find((field) => r[field] !== undefined);
    if (clash !== undefined)
      return issue(
        `claudeCode: a Claude Code subagent takes no ${clash} (its model is claudeCode.model; it works in your folder)`,
        'claudeCode',
      );
  }
  return { value: r as unknown as StartInput };
});

const START_SCHEMA_BASE: JsonSchema = {
  type: 'object',
  properties: {
    role: { type: 'string', enum: [...SUBAGENT_ROLES] },
    title: { type: 'string', minLength: 1, maxLength: 80, description: 'A short task title for its crew card.' },
    task: { type: 'string', minLength: 1, description: 'Everything it needs to know: it sees none of your context.' },
    mode: { type: 'string', enum: [...MODES], description: 'Lowered to your own mode if higher. Default: yours.' },
    maxCostUsd: { type: 'number', exclusiveMinimum: 0, description: 'Spend cap in US dollars (default: yours left).' },
    maxSteps: { type: 'integer', minimum: 1, description: 'At most this many model calls.' },
    tier: {
      type: 'object',
      properties: { tier: { type: 'string', enum: [...TIERS] }, reason: { type: 'string', minLength: 1 } },
      required: ['tier', 'reason'],
      description: 'Ask for a model tier; the reason is recorded and shown on its card.',
    },
    lane: {
      type: 'object',
      properties: { laneId: { type: 'string' }, branch: { type: 'string' } },
      required: ['laneId', 'branch'],
      description:
        'Give it its own worktree on this branch, where this app gives workers one (if not, the start is refused and says what to do instead). Without a lane it works in your folder.',
    },
    project: {
      type: 'string',
      minLength: 1,
      maxLength: 200,
      description:
        'Run it in ANOTHER project you can see (its id or name, from list_my_projects) when the data or the work lives ' +
        'there: it works in that project’s folder under that project’s own mode (at most manual there), ' +
        'instructions, memory and knowledge, and its final words come back to you as data from that project. Not ' +
        'with lane. Omit for your own project.',
    },
  },
  required: ['role', 'title', 'task'],
  additionalProperties: false,
};

/** The longest one wait_for_subagent call holds its caller when it names a timeout. */
const MAX_WAIT_SECONDS = 3_600;

export interface WaitInput {
  readonly subagentId: string;
  /** Return after this many seconds with the worker still running (it goes on). Absent: until it ends. */
  readonly timeoutSeconds?: number;
  /** Do not wait: its outcome if it ended, else what it is doing now (its progress). */
  readonly peek?: boolean;
}

const waitInput = schema<WaitInput>((r) => {
  if (!text(r['subagentId'], 200)) return issue('subagentId: required', 'subagentId');
  const timeout = r['timeoutSeconds'];
  if (timeout !== undefined && !(positive(timeout) && timeout <= MAX_WAIT_SECONDS))
    return issue(`timeoutSeconds: above 0, at most ${String(MAX_WAIT_SECONDS)}`, 'timeoutSeconds');
  const peek = r['peek'];
  if (peek !== undefined && typeof peek !== 'boolean') return issue('peek: true or false', 'peek');
  return {
    value: {
      subagentId: r['subagentId'],
      ...(timeout === undefined ? {} : { timeoutSeconds: timeout }),
      ...(peek === true ? { peek: true } : {}),
    },
  };
});

const WAIT_SCHEMA: JsonSchema = {
  type: 'object',
  properties: {
    subagentId: { type: 'string', minLength: 1 },
    timeoutSeconds: {
      type: 'number',
      exclusiveMinimum: 0,
      maximum: MAX_WAIT_SECONDS,
      description:
        'Give up waiting after this many seconds: you get its progress instead, and it goes on in the background. ' +
        'Omit to wait until it ends.',
    },
    peek: {
      type: 'boolean',
      description:
        'true: do not wait. Answers its outcome if it ended, else what it is doing now: its current call, its steps ' +
        'and time so far, and its last few steps (what it ran, what it said).',
    },
  },
  required: ['subagentId'],
  additionalProperties: false,
};

const messageInput = schema<MessageInput>((r) => {
  if (!text(r['subagentId'], 200)) return issue('subagentId: required', 'subagentId');
  if (!text(r['message'], 20_000)) return issue('message: 1 to 20000 characters', 'message');
  const steer = r['steer'];
  if (steer !== undefined && typeof steer !== 'boolean') return issue('steer: true or false', 'steer');
  return { value: { subagentId: r['subagentId'], message: r['message'], ...(steer === true ? { steer } : {}) } };
});

export interface MessageInput {
  readonly subagentId: string;
  readonly message: string;
  /** Steer a RUNNING worker now (the message lands at its next step, same round). */
  readonly steer?: boolean;
}

const MESSAGE_SCHEMA: JsonSchema = {
  type: 'object',
  properties: {
    subagentId: { type: 'string', minLength: 1 },
    message: {
      type: 'string',
      minLength: 1,
      description: 'Precise corrections or the next step: what is wrong, where, and the check that must pass.',
    },
    steer: {
      type: 'boolean',
      description:
        'true: the worker is still running and you steer it now (a correction, a narrower scope, "stop after X"); ' +
        'the message lands at its next step, in the same round. Without it a running worker is refused.',
    },
  },
  required: ['subagentId', 'message'],
  additionalProperties: false,
};

/** What `wait_for_subagent` answers: the outcome, and for a named worker the session's worker spend. */
export type WaitResult = SubagentOutcome & {
  readonly workerSpend?: WorkerSpend | null;
  /** A Claude Code worker on a subscription: its cost reads 0 because it is unmetered, not because it was free. */
  readonly costNote?: string;
};

/** Everything `wait_for_subagent` may answer: the outcome, or the worker still running. */
export type WaitAnswer = WaitResult | StillRunning;

/**
 * A wait that returned before the worker ended (backlog parent-agent-free-while-subagents-run): its time was up, or the
 * person wrote to the session. The worker goes on; its progress says what it is doing.
 */
export interface StillRunning {
  readonly subagentId: string;
  readonly status: 'running';
  readonly why: 'timeout' | 'person_message' | 'peek';
  readonly progress: SubagentProgress;
  readonly note: string;
}

/**
 * Where a wait learns that the person wrote to the session while it waits (backlog
 * force-task-to-background-after-the-fact): resolves when a message from the person waits for the session's running
 * turn; `signal` ends the watch. Absent: a wait returns only at its end or its timeout.
 */
export type PersonWrote = (sessionId: string, signal: AbortSignal) => Promise<void>;

const STILL_RUNNING_NOTE: Record<StillRunning['why'], string> = {
  peek:
    'It is still running in the background. Wait for it (wait_for_subagent), steer it (message_subagent), or ' +
    'leave it: its result comes back to this session when it ends.',
  timeout:
    'It is still running and goes on in the background. Call wait_for_subagent again to keep waiting, ' +
    'peek_subagent to see what it does, or message_subagent to steer it.',
  person_message:
    'The person sent you a message: answer it now. The worker goes on in the background; wait for it again ' +
    'afterwards (wait_for_subagent), or tell the person it is still working.',
};

export const SUBSCRIPTION_COST_NOTE = 'subscription (unmetered)';

/** Each crew's workers that run on Claude Code (their cost reads 0 on a subscription). */
const claudeWorkers = new WeakMap<Crew, Set<string>>();
function claudeWorkersOf(crew: Crew): Set<string> {
  let found = claudeWorkers.get(crew);
  if (found === undefined) {
    found = new Set();
    claudeWorkers.set(crew, found);
  }
  return found;
}

/** The session's Frontier use, said with each start so the parent and the person see the cap before it bites. */
const frontierOf = (crew: Crew): Pick<StartResult, 'frontier'> => {
  const { frontierCalls: used, frontierCap: cap } = crew.snapshot();
  return used === 0 ? {} : { frontier: { used, cap, remaining: Math.max(0, cap - used) } };
};

/** What `message_subagent` answers: the worker and the round it is now on (wait for it with `wait_for_subagent`). */
export interface MessageResult {
  readonly subagentId: string;
  readonly round: number;
  /** It was running and `steer` was set: the message lands at its next step, in this same round. */
  readonly steered?: true;
}

/**
 * Parent by request (./worker.ts): what a host passes to offer `model`, `escalate` and `message_subagent`. Without it
 * the tools are exactly as before.
 */
export interface WorkerTools {
  readonly resolve: ResolveWorkerModel;
  /**
   * Whether the person's own message asked for Frontier for this work: by naming the model (`asked`, the words the
   * parent passed), or by saying "frontier" (its `person` way in). Read from the person's text, never the parent's.
   * Default: no.
   */
  readonly personFrontier?: (context: { readonly sessionId: string; readonly asked: string | null }) => boolean;
  /** The Frontier budget an escalation draws on (default: every way in, the session cap only). */
  readonly frontierBudget?: FrontierBudget;
  /** The organisation's Frontier use in the budget's period (default: none counted beyond the session's). */
  readonly frontierPeriod?: () => { readonly costUsd: number; readonly calls: number };
  /**
   * The models the parent may name, with their tier, abilities, context, price and where they run: what `list_models`
   * answers. Absent: the tool is not offered (a refusal's near matches are all the parent sees).
   */
  readonly list?: (signal: AbortSignal) => Promise<readonly WorkerCatalogueModel[]>;
  /**
   * The project's default worker model (its settings) as a catalogue id, or null when it has none: a worker on this
   * app's own agent whose parent names no model runs on it (./harness.ts), and `list_models` marks it. Read per start.
   * Absent: no default.
   */
  readonly defaultModel?: (signal: AbortSignal) => Promise<string | null>;
  /**
   * Each model's best-practice note by catalogue id (2026-12-13; Lab › Models › Best practices): how to use it
   * for a worker. `list_models` adds a listed model's note to its line, and a start on a model with one answers it.
   * Absent: no notes.
   */
  readonly bestPractices?: (signal: AbortSignal) => Promise<ReadonlyMap<string, string>>;
}

/**
 * Claude Code subagents (2026-11-28): what a host passes when the project has a Claude account, to offer
 * `start_subagent`'s `claudeCode` (and `message_subagent` for its follow-ups). Without it neither is offered.
 */
export interface ClaudeSubagents {
  /** The Claude account's name, for the tool's description. */
  readonly account: string;
  /** Claude Code's `--model` name for the words asked (`sonnet`, `claude-sonnet-5-5`), or null when it takes none. */
  readonly model: (asked: string) => string | null;
  /**
   * The crew's members run as Claude Code by default (a Claude Code session's own crew): a start with no harness and
   * no model runs there. Absent or false: this app's agent is the default (./harness.ts).
   */
  readonly byDefault?: boolean;
  /** How its calls are billed: the person's subscription (unmetered) or an API key. Absent: not said. */
  readonly billing?: 'subscription' | 'api';
  /**
   * Another linked Claude account for one subagent (`claudeCode.account`, 2026-12-07): the account the person
   * already linked and may use here that `asked` names (its name or id, any case), or a refusal listing the ones
   * they have. Never a fall back to the project's account. Absent: `claudeCode.account` is not offered.
   */
  readonly named?: (asked: string) => Promise<NamedClaudeAccount>;
  /** The names of the linked Claude accounts `named` takes, for the tool's description. Absent: not listed. */
  readonly accounts?: readonly string[];
}

/** What `ClaudeSubagents.named` answers: the account to run on, or why not (with the linked accounts' names). */
export type NamedClaudeAccount =
  | {
      readonly ok: true;
      readonly id: string;
      readonly label: string;
      readonly billing: 'subscription' | 'api';
    }
  | { readonly ok: false; readonly message: string };

const accountProperty = (claude: ClaudeSubagents) => ({
  type: 'string',
  minLength: 1,
  description:
    'Optional (2026-12-07): run it on another Claude account the person already linked in this app, by its ' +
    'name or id (any case). It must be one they may use here, else the start is refused with the list of their ' +
    "linked accounts (never run on another instead). Absent: the project's account" +
    (claude.accounts === undefined || claude.accounts.length === 0
      ? '.'
      : `. Linked: ${claude.accounts.map((label) => `"${label}"`).join(', ')}.`),
});

const claudeCodeProperty = (claude: ClaudeSubagents) => ({
  type: 'object',
  properties: {
    model: { type: 'string', minLength: 1, description: 'opus, sonnet, haiku, or a claude-… model id' },
    effort: { type: 'string', enum: [...CLAUDE_CODE_EFFORTS] },
    ...(claude.named === undefined ? {} : { account: accountProperty(claude) }),
  },
  required: ['model', 'effort'],
  additionalProperties: false,
  description:
    `Run it as a Claude Code session on the project's Claude account "${claude.account}"${
      claude.named === undefined ? '' : ' (or the linked account claudeCode.account names)'
    } (${
      claude.billing === 'api' ? 'billed to its API key' : "the person's subscription: unmetered, its cost reads 0"
    }) ` +
    "instead of this app's own agent. Pick the model and effort for the job: haiku for quick mechanical work, sonnet " +
    'for most coding, opus for hard or wide work; effort low for simple steps, medium for most, high or max for hard ' +
    "problems. Its task is all it knows: brief it fully. Check its result like any subagent's; message_subagent " +
    'sends a follow-up to the same Claude Code session. Not with model, escalate, entry, tier, lane or project.',
});

type Started =
  | {
      readonly ok: true;
      readonly worker: WorkerModel | null;
      /** Whether the words named the model exactly (false: the nearest match, said back to the parent). */
      readonly exact: boolean;
      readonly escalation: EscalationRecord | null;
      /** The parent's reason for a model above the router's tier (the card's line), or null. */
      readonly recorded: { readonly tier: Tier; readonly reason: string } | null;
    }
  | { readonly ok: false; readonly message: string };

/** Who directs a crew: only its root names worker models, escalates and sends follow-ups (a worker asks its parent). */
const ROOT_ONLY =
  'only the session directing this crew names a worker’s model, escalates or sends a follow-up: say what you need ' +
  'in your final words and your parent decides';

/**
 * Resolves a start's `model` (or, with `projectDefault`, the project's default worker model: ./harness.ts) and checks
 * its `escalate` against the escalation chart.
 */
async function workerOfStart(
  workers: WorkerTools,
  crew: Crew,
  callerSessionId: string,
  input: StartInput,
  signal: AbortSignal,
  projectDefault: boolean,
): Promise<Started> {
  const state = crew.snapshot();
  const root = callerSessionId === state.rootSessionId;
  if (!root && (input.model !== undefined || input.escalate !== undefined)) return { ok: false, message: ROOT_ONLY };
  let worker: WorkerModel | null = null;
  let exact = true;
  if (input.model !== undefined) {
    const match = await workers.resolve(input.model, { sessionId: callerSessionId, signal });
    if (!match.ok) return { ok: false, message: matchRefusal(input.model, match) };
    worker = match.model;
    exact = match.exact;
  } else if (projectDefault && root) {
    const found = await defaultWorkerOf(workers, callerSessionId, signal);
    if (!found.ok) return found;
    worker = found.worker;
    exact = found.exact;
  }
  if (input.effort !== undefined) {
    if (worker === null)
      return {
        ok: false,
        message:
          'effort goes with a worker model: name it with model (list_models shows them), or set the project’s default worker model',
      };
    worker = { ...worker, effort: input.effort };
  } else if (worker !== null && worker.effort === null) {
    // No effort asked: medium (2026-12-11: a worker sent none ran Qwen at its template's longest thinking, with no
    // ceiling, and overthought and looped; a chat on Qwen at medium thinks briefly under a 16k-token ceiling).
    worker = { ...worker, effort: DEFAULT_WORKER_EFFORT };
  }
  const fromDefault = worker?.projectDefault === true;
  const period = workers.frontierPeriod?.() ?? { costUsd: 0, calls: 0 };
  const frontier = {
    use: { sessionCalls: state.frontierCalls, periodCostUsd: period.costUsd, periodCalls: period.calls },
    budget: workers.frontierBudget ?? DEFAULT_ESCALATION_FRONTIER,
    sessionCap: state.frontierCap,
  };
  // The project's default is the person's own pick (its settings): it needs no reason, and it is Frontier's `person`.
  const personFrontier =
    fromDefault || (workers.personFrontier?.({ sessionId: callerSessionId, asked: input.model ?? null }) ?? false);
  if (input.escalate === undefined) {
    if (worker === null) return { ok: true, worker, exact, escalation: null, recorded: null };
    // A fresh worker on a named model passes the same chart: above the router's tier needs the written reason.
    const admitted = admitNamedWorker({
      routed: routeTask({ kind: ROLE_KIND[input.role], paths: [], hotPaths: [], failures: {}, personPick: null }),
      to: worker,
      reason: input.reason ?? null,
      personFrontier,
      frontier,
    });
    if (!admitted.ok) return { ok: false, message: `${worker.displayName} (${worker.tier}): ${admitted.reason}` };
    // The default's card already says why (./worker.ts › `workerReason`): only a reason the parent wrote is added.
    const recorded =
      admitted.recorded === null || (fromDefault && input.reason === undefined)
        ? null
        : { tier: worker.tier, reason: admitted.recorded.reason ?? '' };
    return { ok: true, worker, exact, escalation: null, recorded };
  }
  const from: CrewMember | undefined = state.members.find(
    (member) => member.id === input.escalate?.fromSubagentId && member.parentId === null,
  );
  if (from === undefined)
    return { ok: false, message: `no worker ${input.escalate.fromSubagentId} of yours to take over from` };
  if (from.endedAt === null)
    return { ok: false, message: `worker ${from.id} is still running: wait for it before handing its task on` };
  const toTier = worker?.tier ?? input.tier?.tier;
  if (toTier === undefined) return { ok: false, message: 'an escalation names the stronger model (model) or a tier' };
  const decided = decideEscalation({
    from: {
      subagentId: from.id,
      modelId: from.worker?.modelId ?? from.modelId,
      tier: from.worker?.tier ?? from.tier,
      rounds: from.rounds,
    },
    to: { modelId: worker?.modelId ?? null, tier: toTier },
    reason: input.escalate.reason,
    personFrontier,
    frontier,
  });
  return decided.ok
    ? { ok: true, worker, exact, escalation: decided.record, recorded: null }
    : { ok: false, message: `escalation refused: ${decided.reason}` };
}

/** What `start_subagent` answers: the id, and for a named worker the model it resolved to (said back, never silent). */
export interface StartResult {
  readonly subagentId: string;
  readonly model?: {
    readonly id: string;
    readonly name: string;
    readonly tier: Tier;
    readonly asked: string;
    /** False: the words were not a model's own name, and this is the nearest reachable one. */
    readonly exact: boolean;
    /** True: no model was named, and this is the project's default worker model (`harness: 'cuck-code'`). */
    readonly projectDefault?: boolean;
  };
  readonly escalatedFrom?: { readonly subagentId: string; readonly reason: string };
  /** A Claude Code subagent: the model and effort it runs with, and the Claude account it runs on. */
  readonly claudeCode?: ClaudeCodeChoice & { readonly account: string };
  /** How a Claude Code subagent's account bills: subscription is unmetered (its cost reads 0); api is billed to its key. */
  readonly billing?: 'subscription' | 'api';
  /**
   * The session's Frontier calls: used, the cap (the project's `frontierCap` setting) and what is left. Said once the
   * session has made one, so a start that never touches the cap answers as before.
   */
  readonly frontier?: { readonly used: number; readonly cap: number; readonly remaining: number };
  /** The ladder entry asked for, when the words were a model's name rather than an entry id (said back, never silent). */
  readonly entry?: { readonly asked: string; readonly id: string; readonly model?: string };
  /** The worker model's best-practice note (`WorkerTools.bestPractices`), when it has one: brief and check it by it. */
  readonly bestPractice?: string;
}

/** Letters and digits only, lower-cased, parentheses dropped: "Qwen3.8 27B (local)" and "qwen3-8-27b" meet. */
const plain = (words: string): string =>
  words
    .replace(/\([^)]*\)/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');

function distance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i += 1) {
    const next = [i];
    for (let j = 1; j <= b.length; j += 1)
      next.push(
        Math.min((row[j] ?? 0) + 1, (next[j - 1] ?? 0) + 1, (row[j - 1] ?? 0) + (a[i - 1] === b[j - 1] ? 0 : 1)),
      );
    row = next;
  }
  return row[b.length] ?? 0;
}

/**
 * The ladder entry a start's `entry` names (2026-12-03: an id off the list, a model's id say, fell silently to the
 * rules' cheapest entry): its id, else the first entry whose model the words name, else a refusal with the nearest.
 */
export function entryOfStart(
  asked: string | undefined,
  menu: LadderMenu | null,
):
  | { readonly ok: true; readonly id?: string; readonly model?: string }
  | { readonly ok: false; readonly message: string } {
  if (asked === undefined || menu === null || menu.entries.length === 0)
    return asked === undefined ? { ok: true } : { ok: true, id: asked };
  if (menu.entries.some((entry) => entry.id === asked)) return { ok: true, id: asked };
  const words = plain(asked);
  const byModel = menu.entries.find((entry) => entry.model !== undefined && plain(entry.model) === words);
  if (byModel !== undefined)
    return { ok: true, id: byModel.id, ...(byModel.model === undefined ? {} : { model: byModel.model }) };
  const near = menu.entries
    .map((entry) => ({
      entry,
      far: Math.min(distance(words, plain(entry.id)), distance(words, plain(entry.model ?? entry.id))),
    }))
    .sort((a, b) => a.far - b.far)
    .slice(0, 3)
    .map(({ entry }) => (entry.model === undefined ? entry.id : `${entry.id} (${entry.model})`));
  return {
    ok: false,
    message:
      `entry: "${asked}" is not an entry of this session's ladder, so nothing was started (no other model is ` +
      `put in its place). The nearest: ${near.join(', ')}. Name one of those ids.`,
  };
}

function startResultOf(
  subagentId: string,
  worker: WorkerModel | null,
  exact: boolean,
  escalation: EscalationRecord | null,
): StartResult {
  return {
    subagentId,
    ...(worker === null
      ? {}
      : {
          model: {
            id: worker.modelId,
            name: worker.displayName,
            tier: worker.tier,
            asked: worker.asked,
            exact,
            ...(worker.projectDefault === true ? { projectDefault: true } : {}),
          },
        }),
    ...(escalation === null
      ? {}
      : { escalatedFrom: { subagentId: escalation.fromSubagentId, reason: escalation.reason } }),
  };
}

/**
 * A worker is addressable from any later reply of the session while its crew is kept: until every worker started in
 * that reply has ended (then the crew is let go, and a follow-up needs a new worker).
 */
const notHere = (subagentId: string): string =>
  `no subagent ${subagentId} here: it is not one of this session's workers, or it ended and every worker started ` +
  'with it has ended too (its crew is let go then). Start a new worker and brief it with what the earlier one did';

/** The ladder as `start_subagent` describes it: the entries in order, and whether the router or the agent picks. */
export interface LadderMenu {
  readonly mode: 'on' | 'off';
  readonly entries: readonly LadderMenuEntry[];
}

/** One open entry as the parent reads it: its tier and model are what makes "simplest first" concrete. */
export interface LadderMenuEntry {
  readonly id: string;
  readonly description: string;
  readonly tier?: string;
  readonly model?: string;
  readonly effort?: string;
  readonly examples?: readonly string[];
}

/** One entry's line in the `entry` field: `id [Model, effort, tier]: when to use it. e.g. a; b`. */
export function ladderLine(entry: LadderMenuEntry, index: number): string {
  const facts = [entry.model, entry.effort === undefined ? undefined : `${entry.effort} effort`, entry.tier]
    .filter((part) => part !== undefined)
    .join(', ');
  const examples = (entry.examples?.length ?? 0) === 0 ? '' : ` e.g. ${(entry.examples ?? []).join('; ')}.`;
  return `${String(index + 1)}. ${entry.id}${facts === '' ? '' : ` [${facts}]`}: ${entry.description}${examples}`;
}

/** What `list_models` lists: one compact line per reachable model (a parent reads a line, not a table). */
export function modelLine(model: WorkerCatalogueModel): string {
  const price =
    model.inputPerMTok === undefined || model.outputPerMTok === undefined
      ? 'price not given'
      : model.inputPerMTok === null || model.outputPerMTok === null
        ? 'price unknown'
        : `$${String(model.inputPerMTok)} in / $${String(model.outputPerMTok)} out per million tokens`;
  const context =
    model.contextTokens === undefined ? '' : `, ${String(Math.round(model.contextTokens / 1000))}k context`;
  const can = (model.capabilities ?? []).length === 0 ? '' : `, can: ${(model.capabilities ?? []).join('/')}`;
  const local = model.local === true ? '; runs on the owner’s machine: slow first start, no per-call charge' : '';
  return `${model.displayName} (${model.modelId}): ${model.tier} tier${can}${context}, ${price}${local}`;
}

/** `model` and `escalate`, offered with a resolver only (so a host without one sees the schema as before). */
/** A worker's effort when its parent asks for none. */
export const DEFAULT_WORKER_EFFORT: ModelEffort = 'medium';

const WORKER_PROPERTIES = {
  effort: {
    type: 'string',
    enum: [...MODEL_EFFORTS],
    description:
      'How hard the worker thinks, with model (or the project default worker). none: NO thinking at all (it answers ' +
      'straight away), only for a purely mechanical step such as running one command. low: a small thinking window, for ' +
      'simple, clear edits. medium (the default): nearly all work. high, xhigh or max: only for a hard problem it failed ' +
      'at medium. A model with a best-practice note (list_models shows it) says which effort suits it: ' +
      'follow the note.',
  },
  model: {
    type: 'string',
    minLength: 1,
    description:
      'Parent by request: run it on this model, in the words used ("qwen 3.8"; list_models says which are reachable, ' +
      'what each is good for and how best to use it). You then check its work and decide: ' +
      'confirm, correct it (message_subagent), fix it yourself, or escalate. The ladder never moves it. A model ' +
      'above the tier this task routes to REQUIRES `reason` (one sentence: why this model; list_models shows each ' +
      "model's tier); Frontier only when the person asked for it.",
  },
  reason: {
    type: 'string',
    minLength: 1,
    description:
      'REQUIRED (one sentence: why this model) whenever `model` is above the tier this task routes to; list_models ' +
      "shows each model's tier. Recorded on its card.",
  },
  escalate: {
    type: 'object',
    properties: { fromSubagentId: { type: 'string', minLength: 1 }, reason: { type: 'string', minLength: 1 } },
    required: ['fromSubagentId', 'reason'],
    description:
      'Hand an earlier worker’s task to this stronger one (name it with model, or ask for tier). A tier above needs ' +
      'the reason; Frontier only when the person named that model themselves, or after a strong worker failed two ' +
      'rounds. Recorded on its card.',
  },
} as const;

function startSchema(menu: LadderMenu | null, workers = false, claude: ClaudeSubagents | null = null): JsonSchema {
  const withWorkers = (schemaOf: JsonSchema): JsonSchema => {
    const base = schemaOf as { readonly properties: Readonly<Record<string, unknown>> };
    return {
      ...schemaOf,
      properties: {
        ...base.properties,
        ...(workers ? WORKER_PROPERTIES : {}),
        ...(claude === null ? {} : { claudeCode: claudeCodeProperty(claude), harness: harnessProperty(claude) }),
      },
    };
  };
  if (menu === null || menu.entries.length === 0) return withWorkers(START_SCHEMA_BASE);
  const list = menu.entries.map(ladderLine).join(' ');
  const who =
    menu.mode === 'on'
      ? 'Routing is on: without an entry the router picks one; an entry you name runs.'
      : 'Routing is off: pick the simplest entry that can do it well.';
  const base = START_SCHEMA_BASE as { readonly properties: Readonly<Record<string, unknown>> };
  return withWorkers({
    ...START_SCHEMA_BASE,
    properties: {
      ...base.properties,
      entry: {
        type: 'string',
        enum: menu.entries.map((entry) => entry.id),
        description: `The model it runs on, from the ladder (simplest first): ${list} ${who}`,
      },
    },
  });
}

/**
 * Finds the crew a session belongs to (its root's), or null when it has none. With `subagentId`: the crew of the
 * session's tree that has that worker, from any reply of the session (a crew outlives the reply that started it).
 */
export type CrewDirectory = (sessionId: string, subagentId?: string) => Crew | null;

/** A worker a parent named directs no workers of its own (see the header): it is offered none of these tools. */
const notAWorker = (session: Pick<AgentSession, 'subagent'>): boolean => !parentDecides(session.subagent);

const WORKER_REFUSAL =
  'a worker its parent named does its brief itself: only its parent starts, follows up or escalates workers';

const START_DESCRIPTION =
  'Starts a subagent on a task and returns its id at once; it runs beside you. Its mode is never above yours, ' +
  'it stops at its budget, and with no lane it can read your tree but not change it. It does not wait: call ' +
  'wait_for_subagent for its result. Start several for independent work; the session caps how many run at once. ' +
  'A worker still running when your reply ends goes on in the background: a later reply of this session can ' +
  'still wait for it or message it, and the person sees it on its card. ' +
  'When the data or work lives in another project, set `project` (from list_my_projects): the child works there ' +
  'with that project’s own knowledge and folder, and reports back to you.';

const LIST_MODELS_DESCRIPTION =
  'Lists the models you may name as a worker (start_subagent `model`): each reachable one with its tier, what it can ' +
  'do (tools, images, reasoning), context size, price per million tokens and whether it runs on the owner’s machine ' +
  '(local: slow first start), and which one is the project’s default worker model (a worker on this app’s own agent ' +
  'with no model runs on it), and a model’s best-practice note when the owner wrote one (which effort suits it, how ' +
  'to brief it). Call it before you pick a worker, so the model fits the job and its price.';

/** A started worker model's note; a note that cannot be read leaves the start's answer as it was (it has started). */
async function noteForStart(
  workers: WorkerTools | null,
  worker: WorkerModel | null,
  signal: AbortSignal,
): Promise<string | undefined> {
  if (worker === null || workers?.bestPractices === undefined) return undefined;
  return workers.bestPractices(signal).then(
    (notes) => notes.get(worker.modelId),
    () => undefined,
  );
}

const NO_NOTES: ReadonlyMap<string, string> = new Map();

/** A listed model's note on its line. */
const noteOf = (notes: ReadonlyMap<string, string>, modelId: string): string => {
  const note = notes.get(modelId);
  return note === undefined ? '' : `. Best practice: ${note}`;
};

interface ListModelsResult {
  readonly models: readonly string[];
  readonly note: string;
}

function listModelsTool(list: NonNullable<WorkerTools['list']>, workers: WorkerTools) {
  return defineTool<StandardSchemaV1<Record<string, never>>, ListModelsResult>({
    name: 'list_models',
    description: LIST_MODELS_DESCRIPTION,
    input: schema<Record<string, never>>(() => ({ value: {} })),
    inputJsonSchema: { type: 'object', properties: {}, additionalProperties: false },
    readOnly: true,
    effect: 'execute',
    tier: 1,
    target: () => 'models',
    offeredTo: notAWorker,
    async execute(context) {
      const { signal } = context;
      const [all, defaultId, notes] = await Promise.all([
        list(signal),
        workers.defaultModel?.(signal) ?? null,
        // Notes that cannot be read leave the list as it was.
        (workers.bestPractices?.(signal) ?? Promise.resolve(NO_NOTES)).catch(() => NO_NOTES),
      ]);
      // The project's default as the catalogue names it (the same forgiving match a start resolves it with).
      const match =
        defaultId === null ? null : await workers.resolve(defaultId, { sessionId: context.session.id, signal });
      const marked = match?.ok === true ? match.model.modelId : null;
      const open = all.filter((model) => model.reachable);
      const counts = `${String(open.length)} reachable of ${String(all.length)} known; the rest have no account or are closed by policy.`;
      return {
        ok: true,
        value: {
          // The project's default worker model is marked where it is listed, and named in the note (./harness.ts).
          models: open.map(
            (model) =>
              `${modelLine(model)}${model.modelId === marked ? DEFAULT_MARK : ''}${noteOf(notes, model.modelId)}`,
          ),
          note:
            workers.defaultModel === undefined
              ? counts
              : `${counts} ${defaultNote(
                  defaultId,
                  open.some((model) => model.modelId === marked),
                )}`,
        },
      };
    },
  });
}

/**
 * `start_subagent` with `claudeCode` or `harness: 'claude-code'`: a Claude Code session on the project's account, with
 * the parent's model and effort (either may be Claude Code's own default with the harness alone), or on the linked
 * account `claudeCode.account` names (2026-12-07), which the host resolves first: refused, nothing started,
 * when it is not one the person linked and may use.
 */
async function startOnClaudeCode(session: AgentSession, crew: Crew, input: StartInput, claude: ClaudeSubagents | null) {
  if (claude === null)
    return {
      ok: false as const,
      reason: 'gap' as const,
      message:
        'this project has no Claude account, so it has no Claude Code subagents: start it without claudeCode or ' +
        'harness claude-code (harness cuck-code runs it on this app’s own agent)',
    };
  // Claude Code has no thinking-off level: none runs as its lowest.
  const askedEffort = input.effort === undefined ? null : input.effort === 'none' ? 'low' : input.effort;
  const asked: ClaudeCodeAsk = input.claudeCode ?? { model: input.model ?? null, effort: askedEffort };
  const model = asked.model === null ? null : claude.model(asked.model);
  if (asked.model !== null && model === null)
    return {
      ok: false as const,
      reason: 'invalid' as const,
      message:
        input.claudeCode === undefined
          ? `model: harness claude-code runs Claude Code, which takes ${CLAUDE_CODE_MODEL_WORDS}, not "${asked.model}" ` +
            '(for another model, use harness cuck-code: this app’s own agent runs it)'
          : `claudeCode.model: Claude Code takes opus, sonnet, haiku or a claude-… model id, not "${asked.model}"`,
    };
  const account = await namedAccountOf(claude, asked.account);
  if (!account.ok) return { ok: false as const, reason: 'refused' as const, message: account.message };
  const choice: ClaudeCodeChoice = {
    model,
    effort: asked.effort,
    ...(account.named === null ? {} : { accountId: account.named.id }),
  };
  const spec: LadderSpec = {
    role: input.role,
    title: input.title,
    task: input.task,
    mode: input.mode ?? session.mode,
    budget: { maxCostUsd: input.maxCostUsd ?? null, maxSteps: input.maxSteps ?? null, maxWallMs: null },
    lane: null,
    tier: null,
    claudeCode: choice,
    harness: 'claude-code',
  };
  const billing = account.named?.billing ?? claude.billing;
  try {
    const handle = await crew.start({ parentSessionId: session.id, spec });
    return {
      ok: true as const,
      value: {
        subagentId: handle.subagentId,
        claudeCode: { model, effort: asked.effort, account: account.named?.label ?? claude.account },
        ...(billing === undefined ? {} : { billing }),
        ...frontierOf(crew),
      } satisfies StartResult,
    };
  } catch (error) {
    return {
      ok: false as const,
      reason: 'refused' as const,
      message: error instanceof Error ? error.message : 'refused',
    };
  }
}

/** The linked account `claudeCode.account` names, as the host resolves it; none named: the crew's own (null). */
async function namedAccountOf(
  claude: ClaudeSubagents,
  asked: string | undefined,
): Promise<
  | { readonly ok: true; readonly named: Extract<NamedClaudeAccount, { ok: true }> | null }
  | { readonly ok: false; readonly message: string }
> {
  if (asked === undefined) return { ok: true, named: null };
  if (claude.named === undefined)
    return {
      ok: false,
      message:
        'claudeCode.account: this session cannot run a subagent on another Claude account; start it without account ' +
        `(it runs on the project's account "${claude.account}")`,
    };
  const named = await claude.named(asked);
  return named.ok ? { ok: true, named } : named;
}

export function subagentToolSet(
  directory: CrewDirectory,
  ladder: LadderMenu | null = null,
  workers: WorkerTools | null = null,
  claude: ClaudeSubagents | null = null,
  personWrote: PersonWrote | null = null,
): ToolSet {
  // Claude Code workers of each crew: their cost reads 0 on a subscription, which `wait_for_subagent` says. Kept
  // with the crew, which outlives this reply's tool set (a later reply waits for an earlier reply's worker).
  const onClaude = (crew: Crew): Set<string> => claudeWorkersOf(crew);
  const set = defineToolSet('agents', () => [
    defineTool<StandardSchemaV1<StartInput>, StartResult>({
      name: 'start_subagent',
      description:
        workers === null
          ? START_DESCRIPTION
          : `${START_DESCRIPTION} Asked to have another model do the work ("have qwen do it"), set model and follow ` +
            `the ${PARENT_BY_REQUEST} skill (load it with use_skill): you plan, brief, check and decide.`,
      input: startInput,
      inputJsonSchema: startSchema(ladder, workers !== null, claude),
      readOnly: true,
      effect: 'execute',
      tier: 1,
      target: (input) =>
        input.project === undefined
          ? `${input.role}: ${input.title}`
          : `${input.role} in project ${input.project}: ${input.title}`,
      offeredTo: notAWorker,
      async execute(context, input) {
        if (!notAWorker(context.session)) return { ok: false, reason: 'refused', message: WORKER_REFUSAL };
        const crew = directory(context.session.id);
        if (crew === null) return { ok: false, reason: 'gap', message: 'this session cannot start subagents' };
        if (input.claudeCode !== undefined || input.harness === 'claude-code') {
          const started = await startOnClaudeCode(context.session, crew, input, claude);
          if (started.ok) onClaude(crew).add(started.value.subagentId);
          return started;
        }
        if (workers === null && (input.model !== undefined || input.escalate !== undefined))
          return { ok: false, reason: 'gap', message: 'naming a worker model is not available in this session' };
        const named =
          workers === null
            ? ({ ok: true, worker: null, exact: true, escalation: null, recorded: null } as const)
            : await workerOfStart(
                workers,
                crew,
                context.session.id,
                input,
                context.signal,
                usesProjectDefault(input, claude),
              );
        if (!named.ok) return { ok: false, reason: 'refused', message: named.message };
        const entry = entryOfStart(input.entry, ladder);
        if (!entry.ok) return { ok: false, reason: 'refused', message: entry.message };
        const spec: LadderSpec = {
          role: input.role,
          title: input.title,
          task: input.task,
          mode: input.mode ?? context.session.mode,
          budget: { maxCostUsd: input.maxCostUsd ?? null, maxSteps: input.maxSteps ?? null, maxWallMs: null },
          lane: input.lane ?? null,
          // A named model's own tier decides its calls; `tier` then carries only the reason for one above the router's.
          tier: named.worker === null ? (input.tier ?? null) : named.recorded,
          ...(entry.id === undefined ? {} : { entry: entry.id }),
          ...(named.worker === null ? {} : { worker: named.worker }),
          ...(named.escalation === null ? {} : { escalation: named.escalation }),
          // Asked for this app's own agent: a Claude Code session's crew never sends it to the Claude account.
          ...(input.harness === 'cuck-code' ? { harness: 'cuck-code' as const } : {}),
        };
        try {
          const handle = await crew.start({
            parentSessionId: context.session.id,
            spec,
            ...(input.project === undefined ? {} : { project: input.project }),
          });
          // B-models-05: in a Claude Code session's crew a worker with no harness, model, escalation, entry or other
          // project runs on Claude Code by default (server/features/sessions/crew-on-claude-code.ts): said like an
          // explicit one, with Claude Code's default model and effort and how the account bills.
          const claudeByDefault =
            claude?.byDefault === true &&
            input.harness === undefined &&
            named.worker === null &&
            named.escalation === null &&
            entry.id === undefined &&
            input.project === undefined;
          if (claudeByDefault) onClaude(crew).add(handle.subagentId);
          // A by-default Claude Code worker's start answers as before (its cost note comes with its wait).
          // The worker model's note (Lab › Models › Best practices), so the brief and the check follow it.
          const note = await noteForStart(workers, named.worker, context.signal);
          const started = {
            ...startResultOf(handle.subagentId, named.worker, named.exact, named.escalation),
            ...frontierOf(crew),
            ...(note === undefined ? {} : { bestPractice: note }),
          };
          return {
            ok: true,
            value:
              input.entry === undefined || entry.id === undefined || entry.id === input.entry
                ? started
                : {
                    ...started,
                    entry: {
                      asked: input.entry,
                      id: entry.id,
                      ...(entry.model === undefined ? {} : { model: entry.model }),
                    },
                  },
          };
        } catch (error) {
          return { ok: false, reason: 'refused', message: error instanceof Error ? error.message : 'refused' };
        }
      },
    }),
    defineTool<StandardSchemaV1<WaitInput>, WaitAnswer>({
      name: 'wait_for_subagent',
      description:
        'Waits for one of your subagents to finish and returns its outcome: done, failed or stopped (with why: a ' +
        'budget, a person, its parent), its final words, its spend in US dollars (its own subagents included) and ' +
        'its worktree. Its final words are its claim, not a proof: check what matters. With timeoutSeconds, or ' +
        'when the person sends you a message meanwhile, it returns early with status running and the worker’s ' +
        'progress; the worker goes on in the background. peek: true answers at once (what it is doing now).' +
        (workers === null
          ? ''
          : " Once you named a worker's model, also the session's workerSpend: the named workers' spend against " +
            'the same tokens at your own model (an estimate of you doing it alone).'),
      input: waitInput,
      inputJsonSchema: WAIT_SCHEMA,
      readOnly: true,
      effect: 'execute',
      tier: 1,
      target: (input) => input.subagentId,
      offeredTo: notAWorker,
      async execute(context, input) {
        if (!notAWorker(context.session)) return { ok: false, reason: 'refused', message: WORKER_REFUSAL };
        const found = directory(context.session.id, input.subagentId);
        const crew = found?.has(input.subagentId) === true ? found : null;
        if (crew === null) return { ok: false, reason: 'invalid', message: notHere(input.subagentId) };
        const watch = new AbortController();
        const wrote = new AbortController();
        let why: StillRunning['why'] = input.peek === true ? 'peek' : 'timeout';
        personWrote?.(context.session.id, watch.signal).then(
          () => {
            why = 'person_message';
            wrote.abort();
          },
          () => undefined,
        );
        const outcome = await crew
          .waitFor(context.session.id, input.subagentId, context.signal, {
            ...(input.peek === true
              ? { timeoutMs: 0 }
              : input.timeoutSeconds === undefined
                ? {}
                : { timeoutMs: input.timeoutSeconds * 1000 }),
            until: wrote.signal,
          })
          .finally(() => {
            watch.abort();
          });
        if (outcome === null) {
          const progress = crew.progress(input.subagentId);
          if (progress === null) return { ok: false, reason: 'invalid', message: notHere(input.subagentId) };
          const still: StillRunning = {
            subagentId: input.subagentId,
            status: 'running',
            why,
            progress,
            note: STILL_RUNNING_NOTE[why],
          };
          return { ok: true, value: still };
        }
        // Parent by request: what the closing summary reports (the workers' spend against the parent alone).
        const workerSpend = workers === null ? null : crew.snapshot().workerSpend;
        const costNote =
          onClaude(crew).has(input.subagentId) && claude?.billing === 'subscription'
            ? { costNote: SUBSCRIPTION_COST_NOTE }
            : {};
        return {
          ok: true,
          value: { ...outcome, ...(workerSpend === null ? {} : { workerSpend }), ...costNote },
        };
      },
    }),
    ...(workers?.list === undefined ? [] : [listModelsTool(workers.list, workers)]),
    ...(workers === null && claude === null
      ? []
      : [
          defineTool<StandardSchemaV1<MessageInput>, MessageResult>({
            name: 'message_subagent',
            description:
              'Sends a worker of yours a message. A finished one gets a follow-up: a new round with its context kept ' +
              '(precise corrections after you checked its work, or the next step). A running one, with steer: true, ' +
              'is steered: the message lands at its next step, in the same round (a correction, a narrower scope). ' +
              'Returns the round it is on; call wait_for_subagent for its result. One stopped on a spent budget goes on once ' +
              'that budget has room again (a raised frontierCap, another tier); one a person stopped does not.',
            input: messageInput,
            inputJsonSchema: MESSAGE_SCHEMA,
            readOnly: true,
            effect: 'execute',
            tier: 1,
            target: (input) => input.subagentId,
            offeredTo: notAWorker,
            async execute(context, input) {
              if (!notAWorker(context.session)) return { ok: false, reason: 'refused', message: WORKER_REFUSAL };
              const found = directory(context.session.id, input.subagentId);
              if (found !== null && context.session.id !== found.snapshot().rootSessionId)
                return { ok: false, reason: 'refused', message: ROOT_ONLY };
              const crew = found?.has(input.subagentId) === true ? found : null;
              if (crew === null) return { ok: false, reason: 'invalid', message: notHere(input.subagentId) };
              try {
                const steered =
                  input.steer === true &&
                  crew.snapshot().members.find((m) => m.id === input.subagentId)?.endedAt === null;
                const handle = await crew.message({
                  callerSessionId: context.session.id,
                  subagentId: input.subagentId,
                  message: input.message,
                  ...(input.steer === true ? { steer: true } : {}),
                });
                const round = crew.snapshot().members.find((member) => member.id === handle.subagentId)?.rounds ?? 1;
                return {
                  ok: true,
                  value: { subagentId: handle.subagentId, round, ...(steered ? { steered: true as const } : {}) },
                };
              } catch (error) {
                return { ok: false, reason: 'refused', message: error instanceof Error ? error.message : 'refused' };
              }
            },
          }),
        ]),
  ]);
  // The protocol for directing a named worker rides with the tools that make it possible (./parent-protocol.ts).
  return workers === null ? set : { ...set, builtinSkills: [PARENT_BY_REQUEST_SKILL] };
}
