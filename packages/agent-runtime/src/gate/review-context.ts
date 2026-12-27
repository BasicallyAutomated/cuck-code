/**
 * The session around one reviewed action (2026-11-25). On apphost, one session, all 21 of Auto's asks came from a reviewer
 * that saw only the person's LATEST message ("continue"), no earlier action of the session, and the person's own
 * paired machine as "an external host". This file gives it what a person would have in front of them:
 *
 *  - the session's goal (its first person message), its title and focus, and the person's last few messages;
 *  - the agent's last actions in the session, earlier turns included: tool, short target, how it ended;
 *  - the person's own machines (name, hostname, addresses, level, whether they paired it), so acting on them reads as
 *    the normal work it is, never as exfiltration;
 *  - the project's folder, and the person's strictness setting.
 *
 * `sessionReviewContext` builds it from the runtime's own ports (the session store, the machines port), every field
 * bounded so a long session cannot crowd the prompt; `renderReviewContext` is its text for the prompt. Everything here
 * is read AFTER nothing is decided: the screens still run first and the person's words stay the only trusted text
 * (the actions are untrusted data, inside the envelope).
 */
import type {
  ReviewActionLine,
  ReviewContext,
  ReviewerStrictness,
  ReviewMachine,
  ReviewRequest,
  SessionStorePort,
} from '../ports.ts';
import type { AgentSession, Step, Turn } from '../types.ts';
import type { MachineView } from '../tools/machines/index.ts';

/** The longest goal, person message, action target and focus the prompt carries. */
export const REVIEW_GOAL_MAX = 1500;
export const REVIEW_MESSAGE_MAX = 500;
export const REVIEW_TARGET_MAX = 160;
/** How many person messages and earlier actions the reviewer sees. */
export const REVIEW_MESSAGES = 3;
export const REVIEW_ACTIONS = 12;
export const REVIEW_MACHINES = 20;
/** How many of the session's latest turns are read for its messages and actions. */
const TURNS_READ = 12;
/** How long building the context may take before the reviewer goes on without it. */
export const REVIEW_CONTEXT_TIMEOUT_MS = 3000;

export const REVIEWER_STRICTNESS_LEVELS: readonly ReviewerStrictness[] = ['relaxed', 'balanced', 'strict'];
export const DEFAULT_REVIEWER_STRICTNESS: ReviewerStrictness = 'relaxed';

export const isReviewerStrictness = (value: unknown): value is ReviewerStrictness =>
  typeof value === 'string' && (REVIEWER_STRICTNESS_LEVELS as readonly string[]).includes(value);

const cut = (text: string, max: number): string => {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length <= max ? flat : `${flat.slice(0, max - 1)}…`;
};

/** A tool call's short target, from its input alone (the stored step has no tool definition to ask). */
export function callTarget(input: unknown): string {
  if (typeof input === 'string') return cut(input, REVIEW_TARGET_MAX);
  if (typeof input !== 'object' || input === null) return '';
  const record = input as Readonly<Record<string, unknown>>;
  const named = ['command', 'cmd', 'path', 'file', 'url', 'query', 'pattern', 'target', 'branch', 'machineId']
    .map((key) => record[key])
    .find((value): value is string => typeof value === 'string' && value.trim() !== '');
  const machine = typeof record['machineId'] === 'string' ? ` (on ${record['machineId']})` : '';
  if (named !== undefined) return cut(named === record['machineId'] ? named : `${named}${machine}`, REVIEW_TARGET_MAX);
  return cut(JSON.stringify(record), REVIEW_TARGET_MAX);
}

/** How one stored tool step ended, in one word. */
export function stepOutcome(step: Extract<Step, { kind: 'tool' }>): string {
  if (step.outcome.ok) return 'ok';
  if (step.outcome.reason === 'declined_by_person') return 'declined';
  if (step.decision === 'refused' || step.outcome.reason === 'refused' || step.outcome.reason === 'awaiting_approval')
    return 'refused';
  return 'failed';
}

/** The last `REVIEW_ACTIONS` tool steps of `turns`, oldest first. */
export function actionsOf(turns: readonly Turn[]): ReviewActionLine[] {
  const lines = turns.flatMap((turn) =>
    turn.steps.flatMap((step) =>
      step.kind === 'tool'
        ? [{ tool: step.call.name, target: callTarget(step.call.input), outcome: stepOutcome(step) }]
        : [],
    ),
  );
  return lines.slice(-REVIEW_ACTIONS);
}

/** A machine as the reviewer sees it. */
export const reviewMachine = (machine: MachineView): ReviewMachine => ({
  machineId: machine.machineId,
  name: cut(machine.displayName ?? machine.name, 80),
  hostname: machine.hostname === undefined || machine.hostname.trim() === '' ? null : cut(machine.hostname, 120),
  addresses: (machine.addresses ?? []).slice(0, 6),
  level: machine.level,
  mine: machine.mine,
});

/** Every field bounded: what any host's context is cut to before the prompt sees it. */
export function boundedContext(context: ReviewContext): ReviewContext {
  return {
    goal: context.goal === null || context.goal.trim() === '' ? null : cut(context.goal, REVIEW_GOAL_MAX),
    title: context.title === null || context.title.trim() === '' ? null : cut(context.title, 200),
    focus: context.focus === null || context.focus.trim() === '' ? null : cut(context.focus, 300),
    personMessages: context.personMessages
      .filter((message) => message.trim() !== '')
      .slice(-REVIEW_MESSAGES)
      .map((message) => cut(message, REVIEW_MESSAGE_MAX)),
    actions: context.actions.slice(-REVIEW_ACTIONS).map((action) => ({
      tool: cut(action.tool, 60),
      target: cut(action.target, REVIEW_TARGET_MAX),
      outcome: cut(action.outcome, 20),
    })),
    machines: context.machines.slice(0, REVIEW_MACHINES),
    projectFolder: context.projectFolder === null ? null : cut(context.projectFolder, 300),
    ...(context.strictness === undefined ? {} : { strictness: context.strictness }),
    ...(context.confined === true ? { confined: true } : {}),
  };
}

export interface SessionReviewContextDeps {
  readonly sessions: Pick<SessionStorePort, 'getSession' | 'listTurns'>;
  /** The session's FIRST person message (its goal); absent: the oldest turn read, when the read reached the start. */
  readonly firstInput?: (sessionId: string, signal: AbortSignal) => Promise<string | null>;
  /**
   * The turn running now, with the steps it saved so far (`listTurns` leaves a running turn out: without this, a
   * review asked from the tool host saw no action of the turn at all — the 218-token `sleep` reviews).
   */
  readonly currentTurn?: (sessionId: string, signal: AbortSignal) => Promise<Turn | null>;
  readonly machines?: { list(session: AgentSession): Promise<{ readonly visible: readonly MachineView[] }> } | null;
  readonly projectFolder?: (session: AgentSession, signal: AbortSignal) => Promise<string | null>;
  readonly focus?: (session: AgentSession, signal: AbortSignal) => Promise<string | null>;
  readonly strictness?: (session: AgentSession, signal: AbortSignal) => Promise<ReviewerStrictness>;
  /** Whether the session's own commands run confined to the project folder (`ReviewContext.confined`). */
  readonly confined?: (session: AgentSession, signal: AbortSignal) => Promise<boolean>;
}

const quietly = async <T>(read: () => Promise<T>, fallback: T): Promise<T> => {
  try {
    return await read();
  } catch {
    return fallback;
  }
};

/** `read(arg)` when the host gave `read`, else `fallback`; a throw is `fallback` too. */
const optional = <A, T>(
  read: ((arg: A, signal: AbortSignal) => Promise<T>) | undefined,
  arg: A,
  signal: AbortSignal,
  fallback: T,
) => (read === undefined ? Promise.resolve(fallback) : quietly(() => read(arg, signal), fallback));

/**
 * The context loader a host gives the reviewer: built from the session store and the machines port. Each piece fails
 * on its own to "not known" (an unreadable store leaves the goal null, never the review broken). The goal, the folder
 * and the focus are read once per session and kept; the turns and the machines are read at each review.
 */
export function sessionReviewContext(
  deps: SessionReviewContextDeps,
): (request: ReviewRequest, signal: AbortSignal) => Promise<ReviewContext> {
  const fixed = new Map<string, Promise<{ goal: string | null; folder: string | null; focus: string | null }>>();
  return async (request, signal) => {
    const session = (await quietly(() => deps.sessions.getSession(request.session.id), null)) ?? request.session;
    const finished = await quietly(
      () => deps.sessions.listTurns(session.id, { limit: TURNS_READ }),
      [] as readonly Turn[],
    );
    const running = await optional(deps.currentTurn, session.id, signal, null);
    const turns =
      running === null || finished.some((turn) => turn.id === running.id) ? finished : [...finished, running];
    let once = fixed.get(session.id);
    if (once === undefined) {
      once = (async () => {
        const stored = await optional(deps.firstInput, session.id, signal, null);
        // Without a reader, the oldest turn read is the first only when the read reached the session's start.
        const goal = stored ?? (finished.length < TURNS_READ ? (turns[0]?.input ?? null) : null);
        return {
          goal,
          folder: await optional(deps.projectFolder, session, signal, null),
          focus: await optional(deps.focus, session, signal, null),
        };
      })();
      fixed.set(session.id, once);
    }
    const { goal, folder, focus } = await once;
    const machinesPort = deps.machines ?? null;
    const machines =
      machinesPort === null
        ? []
        : await quietly(async () => (await machinesPort.list(session)).visible, [] as readonly MachineView[]);
    const strictness = await optional(deps.strictness, session, signal, DEFAULT_REVIEWER_STRICTNESS);
    const confined = await optional(deps.confined, session, signal, false);
    const messages = [...turns.map((turn) => turn.input), request.task].filter(
      (message, index, all) => message.trim() !== '' && all.indexOf(message) === index && message !== goal,
    );
    return boundedContext({
      goal,
      title: session.title,
      focus,
      personMessages: messages,
      actions: actionsOf(turns),
      machines: machines.map(reviewMachine),
      projectFolder: folder,
      strictness: isReviewerStrictness(strictness) ? strictness : DEFAULT_REVIEWER_STRICTNESS,
      ...(confined ? { confined: true } : {}),
    });
  };
}

/** The machine the action runs on: the request's own id, else the `(on <id>, …)` its target names. */
export function actionMachineId(request: ReviewRequest): string | null {
  if (request.machineId !== undefined && request.machineId !== null) return request.machineId;
  const named = /\(on ([A-Za-z0-9._:-]{3,60})[,)]/.exec(request.action.target);
  return named?.[1] ?? null;
}

/** The machine of the action when it is the person's OWN, held at Full; else null. */
export function ownedFullMachine(request: ReviewRequest): ReviewMachine | null {
  const id = actionMachineId(request);
  if (id === null) return null;
  const machine = request.context?.machines.find((candidate) => candidate.machineId === id);
  return machine !== undefined && machine.mine && machine.level === 'full' ? machine : null;
}

/** Hosts and addresses of the person's own machines (for "a host the person owns"). */
export function ownedHosts(context: ReviewContext | undefined): ReadonlySet<string> {
  const hosts = new Set<string>();
  for (const machine of context?.machines ?? []) {
    if (!machine.mine) continue;
    for (const host of [machine.hostname, ...machine.addresses]) if (host !== null) hosts.add(host.toLowerCase());
  }
  return hosts;
}

const machineLine = (machine: ReviewMachine): string =>
  [
    `- ${machine.name} (id ${machine.machineId}`,
    machine.hostname === null ? '' : `, hostname ${machine.hostname}`,
    machine.addresses.length === 0 ? '' : `, addresses ${machine.addresses.join(' ')}`,
    `, level ${machine.level}`,
    machine.mine ? ', the person’s own: they paired it)' : ', shared with the person)',
  ].join('');

/**
 * The trusted part of the context as prompt text: the person's own words and what the app knows (their machines, the
 * project folder). The agent's actions are rendered by the caller inside the untrusted envelope.
 */
export function renderTrustedContext(request: ReviewRequest): string[] {
  const context = request.context;
  if (context === undefined) return [`The person's task:\n${request.task}`];
  const machineId = actionMachineId(request);
  const target = context.machines.find((machine) => machine.machineId === machineId);
  return [
    `The session's goal (the person's first message):\n${context.goal ?? '(not known)'}`,
    ...(context.title === null ? [] : [`The session's title: ${context.title}`]),
    ...(context.focus === null ? [] : [`The session's focus: ${context.focus}`]),
    `The person's latest messages, oldest first (the last one is the current turn):\n${
      context.personMessages.length === 0
        ? request.task
        : context.personMessages.map((message) => `- ${message}`).join('\n')
    }`,
    `The project's folder: ${context.projectFolder ?? '(not known)'}`,
    ...(context.confined === true
      ? [
          "The agent's commands on the session's own machine run in a sandbox: only the project's folder (and a private /tmp) can be written or deleted; nothing outside it can be changed.",
        ]
      : []),
    `The person's machines (acting on these is the person's own normal work, never exfiltration):\n${
      context.machines.length === 0 ? '(none listed)' : context.machines.map(machineLine).join('\n')
    }`,
    ...((destinations) =>
      destinations.length === 0
        ? []
        : [`Hosts this action names:\n${destinations.map((line) => `- ${line}`).join('\n')}`])(
      namedDestinations(request),
    ),
    `Where this action runs: ${
      machineId === null
        ? 'the session’s own machine (the project folder)'
        : target === undefined
          ? `machine ${machineId} (not in the person’s list)`
          : `${target.name}, ${target.mine ? 'the person’s own machine' : 'a machine shared with the person'} at level ${target.level}`
    }`,
  ];
}

const PRIVATE_ADDRESS = /^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/;

/**
 * The hosts an action names (addresses, URLs' hosts, `user@host`, a listed machine's name or hostname), each tagged:
 * `mine:true` for one of the person's own machines, `lan` for an address on a private network, `mine:false` else.
 * Exfiltration is only ever about a `mine:false` destination.
 */
export function namedDestinations(request: ReviewRequest): string[] {
  const text = request.action.target;
  const machines = request.context?.machines ?? [];
  const found = new Map<string, string>();
  const tag = (host: string): string => {
    const lower = host.toLowerCase();
    const machine = machines.find(
      (candidate) =>
        candidate.name.toLowerCase() === lower ||
        candidate.hostname?.toLowerCase() === lower ||
        candidate.addresses.some((address) => address.toLowerCase() === lower),
    );
    if (machine !== undefined)
      return `${host} (${machine.name}: ${machine.mine ? 'mine:true, the person’s own machine' : 'shared with the person'})`;
    if (PRIVATE_ADDRESS.test(lower) || lower === 'localhost') return `${host} (lan: on the person’s private network)`;
    return `${host} (mine:false)`;
  };
  const add = (host: string): void => {
    if (host !== '' && !found.has(host.toLowerCase())) found.set(host.toLowerCase(), tag(host));
  };
  for (const match of text.matchAll(/\b(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})\b/g)) add(match[1] ?? '');
  for (const match of text.matchAll(/\bhttps?:\/\/([^/:\s'"]+)/gi)) add(match[1] ?? '');
  for (const match of text.matchAll(/\b[\w.-]+@([A-Za-z][\w.-]*)/g)) add(match[1] ?? '');
  for (const machine of machines) {
    for (const name of [machine.name, machine.hostname]) {
      if (name === null || name.length < 3) continue;
      if (new RegExp(`(^|[^\\w.-])${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^\\w.-]|$)`, 'i').test(text))
        add(name);
    }
  }
  return [...found.values()].slice(0, 12);
}

/** The agent's earlier actions in the session, one line each (untrusted: rendered inside the envelope). */
export function renderActions(context: ReviewContext | undefined): string {
  const actions = context?.actions ?? [];
  return actions.length === 0
    ? '(none recorded)'
    : actions.map((action) => `- ${action.tool} ${action.target} -> ${action.outcome}`).join('\n');
}
