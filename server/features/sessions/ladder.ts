/**
 * A reply's routing ladder (A2.39): the organisation's list (../models/ladder.ts) and the mode that applies to the
 * session (its own, else its project's, else on), read once per reply in the person's tenant. The router and the
 * no-tests reviews run on the hosting's billed model, under the subagent's own ledger context. A person with no
 * organisation gets the shipped list with routing on (there is nowhere to store their own).
 *
 * Learned routing (A4b.10), while the evaluations module runs in this app: the list the router sees is the one
 * without held models (an evaluation scored them below the trusted one and nobody accepted them yet), and a task of a
 * kind with enough evidence starts at its learned entry (`learnedAssignEntry` over the outcomes so far). Each
 * subagent turn the crew judges is recorded as an outcome (`routing_outcomes`, ../evaluations/stats.ts) against the
 * entry that ran it: a failed check is `verifier-failed`, a turn whose checks ran and passed is `verifier-passed`, and
 * a turn with no evidence either way records nothing. The next reply's routing reads it.
 */
import {
  createLadderRouting,
  ROLE_KIND,
  type JudgeInput,
  type LadderMenu,
  type LadderRouting,
} from '@cuckcode/agent-runtime/subagents';
import type { AgentSession, ModelPort, Part } from '@cuckcode/agent-runtime';
import {
  catalogueOf,
  DEFAULT_LADDER,
  entryOpen,
  learnedAssignEntry,
  type Ladder,
  type LadderFailure,
  type LadderGate,
  type LearnedRoutes,
  type RoutingMode,
  type RoutingOutcome,
  tierOfEntry,
} from '@cuckcode/model-routing';
import type { Principal } from '../../core/auth/principal.ts';
import { withTenant } from '../../core/db/tenancy.ts';
import type { AppServices } from '../../core/module.ts';
import { moduleRuns } from '../../core/running-modules.ts';
import { learnedRouting, recordRoutingOutcome, STATS_DECISIONS, type StatsDecisions } from '../evaluations/stats.ts';
import { decisionWiringFor } from '../models/decision.ts';
import { effectiveRouterModel, loadLadder, routingModeView } from '../models/ladder.ts';
import { modelRefusalFor } from '../governance/model-gate.ts';
import { actorOf, sealingKey } from '../accounts/context.ts';
import { apiCallable, NO_API_ACCOUNT } from '../accounts/api-callable.ts';
import { localTurnPieces } from './local-hosting.ts';
import { currentLedgerReply } from '../ledger/reply-scope.ts';

export interface LadderConfigRead {
  readonly ladder: Ladder;
  readonly mode: RoutingMode;
  readonly gate?: LadderGate;
  /** The organisation's learned rates (A4b.10); null without the evaluations module or an organisation. */
  readonly learned: LearnedRoutes | null;
  /** The model the router runs on (a project's, else the app's); null: the first Fast entry (./ladder-router.ts). */
  readonly routerModelId?: string | null;
}

/** What the verifier swaps for a mutant (the shipped routing swaps nothing). */
export interface LadderRoutingVariant {
  readonly stats?: StatsDecisions;
  /** false: the held models stay on the list (a mutant that routes them). */
  readonly dropHeld?: boolean;
  /**
   * True where the session's calls go through the person's accounts (the app's own hosting): an entry no account can
   * call through the API now is closed (../accounts/api-callable.ts). A proof's scripted hosting calls no account.
   */
  readonly apiGate?: boolean;
}

export async function ladderConfigFor(
  services: AppServices,
  principal: Principal,
  session: Pick<AgentSession, 'id' | 'projectId'>,
  variant: LadderRoutingVariant = {},
): Promise<LadderConfigRead> {
  if (principal.org === null) return { ladder: DEFAULT_LADDER, mode: 'on', learned: null };
  const orgId = principal.org.id;
  return withTenant(services.db, { userId: principal.userId, orgId }, async (db) => {
    const view = await routingModeView(db, session.projectId, session.id);
    // A4b.4: an entry whose vendor is blocked here (or outside the AI policy) is skipped by the router, and said.
    // Local mode without the governance module has no blocks to read (./local-hosting.ts). So is an entry no account
    // of the person's can call through the API now (../accounts/api-callable.ts: a subscription-only Claude model, a
    // key at its limit or refused), which the router otherwise picked and the reply failed on.
    const governed = localTurnPieces(services).modelGate
      ? await modelRefusalFor(db, { orgId, projectId: session.projectId })
      : null;
    const callable =
      variant.apiGate === true && moduleRuns(services, 'accounts')
        ? await apiCallable({ db, key: sealingKey(services), now: services.now }, actorOf(principal), session.projectId)
        : null;
    const blocked =
      governed === null && callable === null
        ? null
        : (modelId: string): string | null =>
            governed?.(modelId) ?? (callable === null || callable(modelId) ? null : NO_API_ACCOUNT);
    const gate = blocked === null ? {} : { gate: { blocked } };
    const routerModelId = await effectiveRouterModel(db, session.projectId);
    if (!moduleRuns(services, 'evaluations')) {
      const { ladder } = await loadLadder(db);
      return { ladder, mode: view.effective, ...gate, learned: null, routerModelId };
    }
    // A4b.10: the list without held models, and the rates learned so far.
    const read = await learnedRouting(db, variant.stats ?? STATS_DECISIONS);
    const ladder = variant.dropHeld === false ? (await loadLadder(db)).ladder : read.ladder;
    return { ladder, mode: view.effective, ...gate, learned: read.learned, routerModelId };
  });
}

export async function ladderRoutingFor(
  services: AppServices,
  principal: Principal,
  session: Pick<AgentSession, 'id' | 'projectId'>,
  model: ModelPort,
  variant: LadderRoutingVariant = {},
): Promise<LadderRouting> {
  const { learned, ...config } = await ladderConfigFor(services, principal, session, variant);
  // The optional decision model for the router (Lab › Models › Routing mode); only when routing is on.
  const decision = config.mode === 'on' ? (await decisionWiringFor(services, principal)).router : null;
  const routing = createLadderRouting({
    // A reply on the person's pick runs its subagents on that pick too (./hosting.ts › helperOnPick): no router call.
    config: {
      ...config,
      catalogue: catalogueOf(),
      decision,
      pinnedReply: () => (currentLedgerReply()?.pinnedModelId ?? null) !== null,
    },
    model,
    ...(learned === null ? {} : { decide: { assignEntry: learnedAssignEntry(learned) } }),
  });
  const org = principal.org;
  if (learned === null || org === null) return routing;
  return recordingOutcomes(routing, (outcome) =>
    withTenant(services.db, { userId: principal.userId, orgId: org.id }, (db) =>
      recordRoutingOutcome(db, { ...outcome, orgId: org.id, sessionId: session.id, at: services.now() }),
    ).catch((error: unknown) => {
      services.log.warn({ err: error }, 'routing: could not record the outcome of a subagent turn');
    }),
  );
}

/** One judged subagent turn, as `routing_outcomes` keeps it (the organisation, session and time are the host's). */
export interface JudgedOutcome {
  readonly taskId: string;
  readonly modelId: string;
  readonly entryId: string;
  readonly taskKind: string;
  readonly outcome: RoutingOutcome;
}

interface ReportItems {
  readonly items?: readonly { readonly kind?: string; readonly text?: string }[];
}

/** A turn whose end-of-task reports name no untested work and no missing verifier: its checks ran. */
function checksRan(parts: readonly Part[]): boolean {
  const reports = parts.filter((part) => part.type === 'known_unknowns') as unknown as readonly ReportItems[];
  if (reports.length === 0) return false;
  return reports.every((report) =>
    (report.items ?? []).every((item) => item.kind !== 'untested' && item.text !== 'no verifier ran on this task'),
  );
}

/** What a judgement says about the entry that ran the turn (null: no evidence either way). */
export function outcomeOf(failure: LadderFailure | null, input: JudgeInput): RoutingOutcome | null {
  if (input.turn?.status !== 'done') return null;
  if (failure === 'verifier-failed') return 'verifier-failed';
  if (failure === null && checksRan(input.parts)) return 'verifier-passed';
  return null;
}

/**
 * The routing, with each judgement recorded against the entry that ran the turn (read before `fail` moves it up).
 * `record` never throws (a failed write is logged): the crew's verdict is the same with or without it.
 */
export function recordingOutcomes(
  routing: LadderRouting,
  record: (outcome: JudgedOutcome) => Promise<void>,
): LadderRouting {
  return {
    ...routing,
    async judge(input) {
      const failure = await routing.judge(input);
      const assigned = routing.assignment(input.sessionId);
      const outcome = outcomeOf(failure, input);
      if (assigned !== null && outcome !== null) {
        await record({
          taskId: input.sessionId,
          modelId: assigned.modelId,
          entryId: assigned.entryId,
          taskKind: ROLE_KIND[input.spec.role],
          outcome,
        });
      }
      return failure;
    },
  };
}

/** What `start_subagent` tells the agent about the list. */
export const ladderMenu = (routing: LadderRouting): LadderMenu => {
  const { catalogue, ladder, gate } = routing.config;
  return {
    mode: routing.config.mode,
    // The parent's briefing (2026-11-24): every OPEN entry with its tier, model, effort, when to use it and
    // examples, in both routing modes, so a parent picking or wrapping a worker knows what each entry is for.
    entries: ladder.entries
      .filter((entry) => entryOpen(entry, catalogue, gate ?? {}))
      .map((entry) => ({
        id: entry.id,
        description: entry.description,
        tier: tierOfEntry(entry, catalogue) ?? 'unknown',
        model: catalogue.get(entry.modelId)?.displayName ?? entry.modelId,
        effort: entry.effort,
        examples: entry.examples,
      })),
  };
};
