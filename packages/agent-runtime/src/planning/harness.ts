/**
 * The harness the loop runs under (A2.24, A2.27, A2.28, A2.29): the session's plan store, the project's invariants,
 * how a tripwire's memory is read, and the verifier a finished task asks. A host passes `HarnessOptions` to
 * `createRuntime`; the runtime resolves them once (`resolveHarness`) and hands the same record to the loop, the gate's
 * answer to the tool host and the tool folders, so the plan the gate checks is the plan `submit_plan` wrote.
 */
import type { VerifierReport } from '../done/index.ts';
import type { Invariant } from '../invariants/index.ts';
import type { RuntimePorts } from '../ports.ts';
import type { AgentSession, Tripwire } from '../types.ts';
import { planEnded } from './policy.ts';
import { memoryPlanStore, type PlanStore } from './store.ts';
import type { PlanRecord } from './types.ts';

export interface VerifierRequest {
  readonly session: AgentSession;
  /** Root-relative files the task changed (edits, and what a command left changed under an approved plan). */
  readonly changedPaths: readonly string[];
  readonly signal: AbortSignal;
}

export interface HarnessOptions {
  /**
   * The project's data folder (`.acme`, the host brand's `projectFolderOf`): where plans and knowledge live, so where
   * the gate refuses the agent's own edits and the scope watch reads the plans. Required: the runtime names no product.
   */
  readonly dataFolder: string;
  /** Where plans live; default in memory (a host persists them in the project's data folder). */
  readonly planStore?: PlanStore;
  /** The project's invariants; only ACCEPTED ones are enforced (`gateChecks`). Default none. */
  readonly invariants?: (projectId: string, signal: AbortSignal) => Promise<readonly Invariant[]>;
  /** The text of a tripwire's memory, as the session's person may see it; null when it cannot be read. */
  readonly tripwireText?: (tripwire: Tripwire, session: AgentSession, signal: AbortSignal) => Promise<string | null>;
  /** What the project's verifier says about a finished task (tests, checks); null when none ran. */
  readonly verifier?: (request: VerifierRequest) => Promise<VerifierReport | null>;
  /**
   * Tripwires already fired, per session (one fires once per session). Default: kept by this runtime. A host that
   * builds a runtime per request passes one map that outlives them.
   */
  readonly firedTripwires?: Map<string, Set<string>>;
}

export interface Harness {
  /** The data folder the host named; null when the runtime has no harness options (no plan files exist then). */
  readonly dataFolder: string | null;
  readonly planStore: PlanStore;
  readonly invariants: (projectId: string, signal: AbortSignal) => Promise<readonly Invariant[]>;
  readonly tripwireText:
    ((tripwire: Tripwire, session: AgentSession, signal: AbortSignal) => Promise<string | null>) | null;
  readonly verifier: ((request: VerifierRequest) => Promise<VerifierReport | null>) | null;
  readonly fired: Map<string, Set<string>>;
}

const NO_INVARIANTS = (): Promise<readonly Invariant[]> => Promise.resolve([]);

export function resolveHarness(given?: HarnessOptions): Harness {
  const options: Partial<HarnessOptions> = given ?? {};
  return {
    dataFolder: options.dataFolder ?? null,
    planStore: options.planStore ?? memoryPlanStore(),
    invariants: options.invariants ?? NO_INVARIANTS,
    tripwireText: options.tripwireText ?? null,
    verifier: options.verifier ?? null,
    fired: options.firedTripwires ?? new Map<string, Set<string>>(),
  };
}

/** How far up a subagent chain the plan is looked for (a subagent works under its parent's plan). */
const MAX_PARENT_HOPS = 8;

/**
 * The plan a session's actions are held to: its own open plan, else the nearest ancestor's (a subagent that edits
 * works under the plan its parent's person approved).
 */
export async function openPlanFor(
  store: PlanStore,
  ports: Pick<RuntimePorts, 'sessions'>,
  session: AgentSession,
): Promise<PlanRecord | null> {
  let current: AgentSession | null = session;
  for (let hop = 0; current !== null && hop <= MAX_PARENT_HOPS; hop += 1) {
    const plan = await store.current(current.id);
    if (plan !== null) return plan;
    if (current.parentId === null) return null;
    current = await ports.sessions.getSession(current.parentId);
  }
  return null;
}

/** Where a session's plans stand, for what repeats the plan to the model (../compaction/recite.ts). */
export interface PlanState {
  /** A plan holds the session's work now (its own open plan, or an ancestor's: `openPlanFor`). */
  readonly open: boolean;
  /** When the session's newest plan ended (closed by the person, or finished), or null when it has not. */
  readonly endedAt: number | null;
}

export async function planStateOf(
  store: PlanStore,
  ports: Pick<RuntimePorts, 'sessions'>,
  session: AgentSession,
): Promise<PlanState> {
  const open = (await openPlanFor(store, ports, session)) !== null;
  const latest = await store.latest(session.id);
  const endedAt = latest === null || !planEnded(latest.status) ? null : (latest.closure?.at ?? latest.updatedAt);
  return { open, endedAt };
}

/** The root-relative paths a call names: its `path`, its `paths`. Nothing else is guessed from free text. */
export function pathsOf(input: unknown): readonly string[] {
  if (typeof input !== 'object' || input === null) return [];
  const record = input as Readonly<Record<string, unknown>>;
  const out: string[] = [];
  if (typeof record['path'] === 'string' && record['path'] !== '') out.push(record['path']);
  const many = record['paths'];
  if (Array.isArray(many)) for (const entry of many) if (typeof entry === 'string' && entry !== '') out.push(entry);
  return out;
}

/** The whole new content a call writes, when it carries one (`write_file`); null for a partial edit. */
export function contentOf(input: unknown): string | null {
  if (typeof input !== 'object' || input === null) return null;
  const content = (input as Readonly<Record<string, unknown>>)['content'];
  return typeof content === 'string' ? content : null;
}
