/**
 * The deploy desk (ledger P.1): the server side of the agent's `deploys` tools (packages/agent-runtime/src/tools/
 * deploys), for the targets this deployment is coupled to. `request_deploy` files a CARD and returns; the deploy is
 * handed to the deploy protocol (./protocol.ts › start, which pauses the sessions and submits it to
 * the detached runner) only when the person accepts that card. The accept works whenever the person gets to it, also
 * after the turn that asked has ended (2026-11-30: a card left on the Approvals page with a live button that
 * started nothing was the bug): the card's own life (its approval's expiry, the app closing, the settings it was filed
 * under being replaced) bounds it, never the turn's. A declined card and a person not allowed by ./access.ts start
 * nothing.
 *
 * What became of an accepted card (handed over, or refused, e.g. a self-deploy without the clearance) is posted into
 * the session that asked as a notice: live in its turn when one is running, else kept for its model's next turn
 * (./notes.ts), so a deploy accepted after the asking turn ended still lands in that session.
 *
 * This app's own deployment (the `self` coupling, D.7) is asked for with a commit and nothing else: a plan the agent
 * supplies is refused (`self_plan_is_computed`), and the desk derives it from the code (./self-plan-rules.ts: the
 * builds, the commits, each added migration and whether it can be undone), so the card the person reads is the deploy.
 */
import { classifyDeploy, type DeployPlan } from '../../../deploy-runner/src/classify.ts';
import type { JobRecord, JobView } from '../../../deploy-runner/src/types.ts';
import type {
  DeployAccess,
  DeployJobInfo,
  DeployWithdrawAnswer,
  DeployRequestAnswer,
  DeployTargetInfo,
} from '@cuckcode/agent-runtime/tools';
import { RunnerDown, type SelfDeployAsk, type StartAnswer } from './protocol.ts';
import type { DeployAsker, DeployRules } from './access.ts';
import { deployPlanOf, type SelfPlan, type SelfPlanRefusal } from './self-plan-rules.ts';

/** The runner as the desk reads it (`RunnerDown` when it cannot be reached). */
export interface DeskRunner {
  jobs(limit: number): Promise<readonly JobRecord[]>;
  job(jobId: string): Promise<JobView | 'not_found'>;
}

export interface DeployCard {
  readonly approvalId: string;
  readonly sessionId: string;
  /**
   * The run (turn) that asked. Recorded only: the person's accept starts the deploy whether that turn still runs or
   * not (2026-11-30).
   */
  readonly runKey: string;
  readonly asker: DeployAsker;
  readonly targetId: string;
  readonly version: string;
  readonly why: string;
  readonly plan: DeployPlan;
  readonly reversible: boolean;
  /** Why it cannot be undone (the classifier's reasons, shortened statements). */
  readonly notReversibleBecause: readonly string[];
  /** A `self` deploy's computed plan (null for any other target). */
  readonly self: SelfPlan | null;
  state: 'pending' | 'accepted' | 'declined' | 'withdrawn' | 'superseded';
}

/** The person's answer to a card: declined (false), accepted, or accepted with the authenticator code they typed. */
export type CardAnswer = boolean | { readonly accepted: true; readonly code: string | null };

export interface DeskDeps {
  readonly rules: DeployRules;
  readonly protocol: { start(ask: SelfDeployAsk): Promise<StartAnswer> };
  readonly runner: DeskRunner;
  /** The person a session acts for, or null. */
  readonly askerOf: (sessionId: string) => DeployAsker | null;
  /** The session's open run, or null when no turn of it is running. */
  readonly runOf: (sessionId: string) => string | null;
  /**
   * Shows the card to the person; true when they accept it. It answers within the card's own life (decided, expired,
   * withdrawn), never ended by the turn that asked: the person may get to it after that turn is over.
   */
  readonly ask: (card: DeployCard) => Promise<CardAnswer>;
  /** This app's own deployment's plan, from the code (./self-plan-rules.ts); absent: no `self` target. */
  readonly selfPlan?: (version: string) => Promise<SelfPlan | SelfPlanRefusal>;
  /** A notice in the session's transcript. */
  readonly notice: (sessionId: string, text: string) => Promise<void>;
  readonly newId: () => string;
  readonly now?: () => Date;
  readonly log?: (line: string) => void;
  /**
   * A verifier's mutant (never set in production): `cardBypassed` hands the deploy over without the person's accept;
   * `agentPlanTrusted` takes a `self` deploy's plan from the agent instead of the code; `turnBound` is the old "That
   * turn" rule (an accept after the asking turn ended starts nothing), the negative control of the late accept.
   */
  readonly mutant?: 'cardBypassed' | 'agentPlanTrusted' | 'turnBound';
}

const VIEW_STATUS = new Set(['running', 'deployed', 'succeeded', 'rolling_back', 'rolled_back', 'aborted', 'failed']);

export class DeployDesk {
  private readonly deps: DeskDeps;
  private readonly cards = new Map<string, DeployCard>();
  private readonly decided: Promise<void>[] = [];

  constructor(deps: DeskDeps) {
    this.deps = deps;
  }

  /** The agent's side (`createDeployToolSet(desk.access)`). */
  readonly access: DeployAccess = {
    targets: (sessionId) => this.targets(sessionId),
    job: (sessionId, jobId) => this.job(sessionId, jobId),
    // The tool call's signal is not the card's: the card outlives the turn that filed it.
    request: (request) => this.request(request),
    withdraw: (request) => Promise.resolve(this.withdraw(request.sessionId, request.approvalId)),
  };

  card(approvalId: string): DeployCard | null {
    return this.cards.get(approvalId) ?? null;
  }

  /**
   * The agent takes back its OWN pending card (the id `request_deploy` returned, with or without the `deploy-` prefix).
   * A card another session filed, one already decided or one that does not exist answers `not_found`: a session never
   * learns of, withdraws or decides another's card, and never decides its own.
   */
  private withdraw(sessionId: string, approvalId: string): DeployWithdrawAnswer {
    const id = approvalId.startsWith('deploy-') ? approvalId : `deploy-${approvalId}`;
    const card = this.cards.get(id);
    if (card?.sessionId !== sessionId) return { status: 'not_found' };
    if (card.state !== 'pending') return { status: 'not_pending', state: card.state };
    card.state = 'withdrawn';
    this.say(`card ${card.approvalId} withdrawn by its session`);
    return { status: 'withdrawn', approvalId: card.approvalId };
  }

  /** Every card decision so far, settled (tests and the verify wait on this). */
  async idle(): Promise<void> {
    await Promise.all(this.decided);
  }

  private allowed(sessionId: string): readonly string[] {
    const asker = this.deps.askerOf(sessionId);
    return this.deps.rules.targets.filter((t) => this.deps.rules.mayAsk(asker, t.id) === null).map((t) => t.id);
  }

  private async targets(sessionId: string): Promise<readonly DeployTargetInfo[] | null> {
    const ids = this.allowed(sessionId);
    let jobs: readonly JobRecord[];
    try {
      jobs = await this.deps.runner.jobs(100);
    } catch (error) {
      if (error instanceof RunnerDown) return null;
      throw error;
    }
    return this.deps.rules.targets
      .filter((t) => ids.includes(t.id))
      .map((t) => {
        const mine = jobs.filter((j) => j.targetId === t.id);
        const last = mine[0] ?? null;
        const live = mine.find((j) => j.status === 'deployed' || j.status === 'succeeded') ?? null;
        return {
          id: t.id,
          name: t.name,
          currentVersion: live?.version ?? null,
          deploying: mine.some((j) => j.status === 'running' || j.status === 'rolling_back'),
          awaitingConfirmation: mine.some((j) => j.status === 'deployed'),
          lastJob: last === null ? null : { id: last.id, version: last.version, status: last.status },
        };
      });
  }

  private async job(sessionId: string, jobId: string): Promise<DeployJobInfo | 'not_found' | 'unreachable'> {
    let view: JobView | 'not_found';
    try {
      view = await this.deps.runner.job(jobId);
    } catch (error) {
      if (error instanceof RunnerDown) return 'unreachable';
      throw error;
    }
    // A job of a target this person may not ask about is no job at all to them.
    if (view === 'not_found' || !this.allowed(sessionId).includes(view.targetId) || !VIEW_STATUS.has(view.status))
      return 'not_found';
    return {
      id: view.id,
      targetId: view.targetId,
      version: view.version,
      status: view.status,
      reversible: view.classification.reversible,
      notReversibleBecause: view.classification.reasons.map((r) => r.what),
      reason: view.reason,
      previousVersion: view.previousVersion,
      snapshotPath: view.snapshotPath,
      steps: view.steps.map((s) => ({ name: s.name, status: s.status, detail: s.detail })),
      log: view.log.slice(-20).map((l) => l.text),
    };
  }

  private async request(request: Parameters<DeployAccess['request']>[0]): Promise<DeployRequestAnswer> {
    const asker = this.deps.askerOf(request.sessionId);
    const refused = this.deps.rules.mayAsk(asker, request.targetId);
    if (refused !== null || asker === null) return { status: 'refused', reason: refused ?? 'no person' };
    const runKey = this.deps.runOf(request.sessionId);
    if (runKey === null) return { status: 'refused', reason: 'no turn of this session is running' };
    const agentPlan: DeployPlan = {
      ...(request.schemaSql === undefined ? {} : { schemaSql: request.schemaSql }),
      ...(request.postPush === undefined ? {} : { postPush: request.postPush.map((s) => ({ ...s })) }),
      ...(request.dataMigrations === undefined ? {} : { dataMigrations: [...request.dataMigrations] }),
    };
    let plan = agentPlan;
    let version = request.version;
    let self: SelfPlan | null = null;
    if (this.deps.rules.coupling(request.targetId) === 'self') {
      const trusted = this.deps.mutant === 'agentPlanTrusted';
      if (!trusted && Object.keys(agentPlan).length > 0)
        return {
          status: 'refused',
          reason:
            'self_plan_is_computed: this app works out its own deploy plan from the code; name a commit of main and nothing else',
        };
      const derived = await this.deps.selfPlan?.(request.version);
      if (derived === undefined) return { status: 'refused', reason: 'self_deploy_unverified: no self target is set' };
      if (derived.kind === 'refused') return { status: 'refused', reason: `${derived.code}: ${derived.message}` };
      self = derived;
      version = derived.version;
      if (!trusted) plan = deployPlanOf(derived);
    }
    const classification = classifyDeploy(plan);
    // An earlier card of this session for the same target that no one has answered is replaced by this one: kept, marked
    // superseded (its approval is taken off the Approvals page by its own poll), never silently dropped.
    const supersedes: string[] = [];
    for (const old of this.cards.values()) {
      if (old.sessionId !== request.sessionId || old.targetId !== request.targetId || old.state !== 'pending') continue;
      old.state = 'superseded';
      supersedes.push(old.approvalId);
      this.say(`card ${old.approvalId} superseded by a newer request for ${old.targetId}`);
    }
    const card: DeployCard = {
      approvalId: `deploy-${this.deps.newId()}`,
      sessionId: request.sessionId,
      runKey,
      asker,
      targetId: request.targetId,
      version,
      why: request.why,
      plan,
      reversible: classification.reversible,
      notReversibleBecause: classification.reasons.map((r) => r.what),
      self,
      state: 'pending',
    };
    this.cards.set(card.approvalId, card);
    this.say(`card ${card.approvalId}: deploy ${card.version} to ${card.targetId}, waiting for the person`);
    this.decided.push(this.decide(card));
    return {
      status: 'awaiting_approval',
      approvalId: card.approvalId,
      reversible: classification.reversible,
      notReversibleBecause: card.notReversibleBecause,
      ...(supersedes.length === 0 ? {} : { supersedes }),
    };
  }

  private async decide(card: DeployCard): Promise<void> {
    const decision: CardAnswer =
      this.deps.mutant === 'cardBypassed' ? true : await this.deps.ask(card).catch(() => false);
    if (card.state !== 'pending') return;
    if (decision === false) {
      card.state = 'declined';
      this.say(`card ${card.approvalId} declined`);
      return;
    }
    // The accept stands whether or not the turn that asked still runs (2026-11-30): nothing below waits on it.
    // The notice goes live into a running turn of the session, or waits for its next one (./notes.ts).
    const turnRuns = this.deps.runOf(card.sessionId) !== null;
    if (this.deps.mutant === 'turnBound' && this.deps.runOf(card.sessionId) !== card.runKey) {
      card.state = 'declined';
      await this.tell(
        card,
        `The deploy of ${card.version} to ${card.targetId} was not started: the turn that asked has ended.`,
      );
      return;
    }
    if (!turnRuns) this.say(`card ${card.approvalId} accepted after its turn ended: starting it`);
    card.state = 'accepted';
    const answer = await this.deps.protocol.start({
      targetId: card.targetId,
      version: card.version,
      plan: card.plan,
      acceptance: {
        approvalId: card.approvalId,
        acceptedBy: card.asker.userId,
        acceptedAt: (this.deps.now?.() ?? new Date()).toISOString(),
        // The authenticator code the person typed on the card: the runner checks it (the app never holds its secret).
        ...(decision === true || decision.code === null ? {} : { code: decision.code }),
      },
      unattended: false,
      outOfOffice: false,
      sessionId: card.sessionId,
      ...(card.self === null
        ? {}
        : {
            self: {
              from: card.self.from,
              to: card.self.to,
              fromCommit: card.self.fromCommit,
              toCommit: card.self.toCommit,
              commitCount: card.self.commitCount,
              migrations: card.self.migrations.map((m) => `${m.module}/${m.file}`),
              reversible: card.reversible,
            },
          }),
    });
    await this.tell(card, startedText(card, answer, turnRuns));
  }

  private async tell(card: DeployCard, text: string): Promise<void> {
    this.say(text);
    await this.deps.notice(card.sessionId, text).catch(() => {
      this.say('could not post the notice in its session');
    });
  }

  private say(line: string): void {
    this.deps.log?.(`deploys: ${line}`);
  }
}

/** What the session that asked is told once the person's accept reached the protocol. */
function startedText(card: DeployCard, answer: StartAnswer, turnRuns: boolean): string {
  const what = `${card.version} to ${card.targetId}`;
  if (answer.status !== 'started') return `The deploy of ${what} was refused (${answer.code}): ${answer.message}`;
  const job = `Deploy job ${answer.jobId}`;
  switch (answer.coupling) {
    case 'target':
      return `${job} (${what}) is on the deploy runner; its outcome will be posted here.`;
    case 'self': {
      const builds = `${card.self?.from ?? '?'} → ${card.version}`;
      return turnRuns
        ? `${job} (${builds}) is on the deploy runner. It builds first while this turn goes on; then this app restarts: every running turn pauses at its next step and continues once the new version passes its health gate (or on the old one, if it fails).`
        : `${job} (${builds}) is on the deploy runner, accepted after the turn that asked had ended. It builds first; then this app restarts, and a [deploy] note in this session says which build it runs on once the health gate has passed (or failed).`;
    }
    default:
      return `${job} (${what}) is on the deploy runner; sessions are paused until its health gate passes.`;
  }
}
