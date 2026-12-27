/**
 * The mock's approval records, trust policies and routing: the same rules the reference server enforces
 * (server/features/approvals), in memory. It holds no data of its own (src/mocks/approvals.mock.ts) and lives as long
 * as the backend.
 *
 * Rules it keeps (docs/recipes/connect-an-approvals-backend.md):
 *  - a decision names the args hash the person saw (stale → `conflict`); approving with edits records their hash;
 *  - a decided request cannot be decided again; a `requireComment` action needs a comment;
 *  - bulk approval accepts `low` risk only;
 *  - execution is claimed once, with the requester's token and the approved args' hash; a dry run never executes;
 *  - expiry applies `expiryAction` (reject by default) the first time a request is read after `expiresAt`;
 *  - "always" scopes become grants: a later matching request is approved by the grant.
 * The one approximation: the mock has one session, so "the session that asked cannot decide" is checked as "a request
 * the signed-in user filed for themself (`requester.kind === 'user'`) cannot be decided by them".
 */
import type {
  ApiError,
  ApprovalAssignee,
  ApprovalCounts,
  ApprovalBatchResult,
  ApprovalCreated,
  ApprovalData,
  ApprovalDecider,
  ApprovalDecision,
  ApprovalExecutionClaim,
  ApprovalRequest,
  ApprovalRouting,
  ApprovalScope,
  CompleteApprovalExecutionRequest,
  CreateApprovalRequest,
  CreateTrustPolicyRequest,
  EvaluateTrustPolicyRequest,
  Id,
  ListApprovalsQuery,
  RespondToApprovalRequest,
  TrustEvaluation,
  TrustPolicy,
  UpdateApprovalRoutingRequest,
  UpdateTrustPolicyRequest,
} from '../../contract/index.ts';
import {
  APPROVAL_CONTRACT_VERSION,
  DEFAULT_APPROVAL_ACTIONS,
  evaluateTrust,
  isLowRisk,
  validateApprovalEdits,
} from '../../contract/index.ts';
import { ApiFailure } from '../../errors.ts';
import { argsHash } from '../../../lib/args-hash.ts';
import type { ApprovalTemplate } from '../../../mocks/approvals.mock.ts';
import { approvalErrors } from '../../../mocks/approvals.mock.ts';
import { compareKeys } from '../../../mocks/paginate.ts';

const MINUTE_MS = 60_000;
const DECIDED: ReadonlySet<ApprovalRequest['status']> = new Set([
  'approved',
  'rejected',
  'expired',
  'cancelled',
  'running',
  'done',
  'failed',
]);
/** The ids of the default actions (`DEFAULT_APPROVAL_ACTIONS`), for decisions nobody clicked (expiry, policy, grant). */
const DEFAULT_ACTION_IDS = { approve: 'approve', reject: 'reject' } as const;
const LOW_OR_MEDIUM: ReadonlySet<string> = new Set(['low', 'medium'] as const);

const fail = (error: ApiError): never => {
  throw new ApiFailure(error.error);
};

/** An "always" approval: the tool, within a scope (`tool`: everywhere; a run; a conversation). */
interface Grant {
  readonly id: Id;
  readonly tool: string;
  readonly scope: Exclude<ApprovalScope, 'once'>;
  /** The run or conversation id (null for `tool`). */
  readonly within: Id | null;
}

export interface ApprovalsStoreOptions {
  readonly templates: readonly ApprovalTemplate[];
  readonly history: readonly Omit<ApprovalRequest, 'argsHash'>[];
  readonly policies: readonly TrustPolicy[];
  readonly routing: ApprovalRouting;
  readonly me: ApprovalAssignee;
  readonly now: () => number;
  readonly newId: () => string;
}

/** A change the fragment reacts to (realtime hints, the dry run's chat messages, notifications). */
export type ApprovalChange =
  | { readonly kind: 'created'; readonly approval: ApprovalRequest }
  | { readonly kind: 'updated'; readonly approval: ApprovalRequest };

export class ApprovalsStore {
  readonly #records = new Map<Id, ApprovalRequest>();
  readonly #tokens = new Map<Id, string>();
  readonly #claimed = new Set<Id>();
  readonly #grants: Grant[] = [];
  #policies: TrustPolicy[];
  #routing: ApprovalRouting;
  readonly #options: ApprovalsStoreOptions;
  readonly #listeners = new Set<(change: ApprovalChange) => void>();
  /** Resolves once every seeded record has its args hash. */
  readonly ready: Promise<void>;

  constructor(options: ApprovalsStoreOptions) {
    this.#options = options;
    this.#policies = [...options.policies];
    this.#routing = options.routing;
    this.ready = this.#seed();
  }

  async #seed(): Promise<void> {
    const now = this.#options.now();
    for (const record of this.#options.history) {
      const hash = await argsHash(record.args);
      const decision =
        record.decision?.effect !== 'approve' ? record.decision : { ...record.decision, approvedArgsHash: hash };
      this.#records.set(record.id, { ...record, argsHash: hash, decision });
    }
    for (const template of this.#options.templates) {
      const { minutesAgo, expiresInMinutes, ...rest } = template;
      this.#records.set(template.id, {
        ...rest,
        argsHash: await argsHash(template.args),
        createdAt: new Date(now - minutesAgo * MINUTE_MS).toISOString(),
        expiresAt: expiresInMinutes === null ? null : new Date(now + expiresInMinutes * MINUTE_MS).toISOString(),
        escalatedAt: null,
        decision: null,
        execution: null,
      });
    }
  }

  /** Listens to changes; returns the unsubscribe. */
  onChange(listener: (change: ApprovalChange) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  #emit(change: ApprovalChange): void {
    for (const listener of this.#listeners) listener(change);
  }

  #iso(): string {
    return new Date(this.#options.now()).toISOString();
  }

  #put(record: ApprovalRequest, kind: ApprovalChange['kind'] = 'updated'): ApprovalRequest {
    this.#records.set(record.id, record);
    this.#emit({ kind, approval: record });
    return record;
  }

  /** Applies expiry to pending requests past `expiresAt` (reads call it, so a countdown that ran out shows expired). */
  sweep(): void {
    const now = this.#options.now();
    for (const record of this.#records.values()) {
      if (record.status !== 'pending' || record.expiresAt === null) continue;
      if (Date.parse(record.expiresAt) > now) continue;
      const approve = record.expiryAction === 'approve' && isLowRisk(record.risk);
      this.#put({
        ...record,
        status: approve ? 'approved' : 'expired',
        decision: this.#decision({
          actionId: approve ? DEFAULT_ACTION_IDS.approve : DEFAULT_ACTION_IDS.reject,
          effect: approve ? 'approve' : 'reject',
          decidedBy: { kind: 'expiry', id: null, name: null },
          approvedArgsHash: approve ? record.argsHash : null,
        }),
      });
    }
  }

  #decision(
    patch: Pick<ApprovalDecision, 'actionId' | 'effect' | 'decidedBy' | 'approvedArgsHash'> & Partial<ApprovalDecision>,
  ): ApprovalDecision {
    return {
      scope: 'once',
      editedArgs: null,
      comment: null,
      payload: null,
      decidedAt: this.#iso(),
      ...patch,
    };
  }

  get(id: Id): ApprovalRequest {
    this.sweep();
    return this.#records.get(id) ?? fail(approvalErrors.notFound);
  }

  /** The records a query selects, ascending by (createdAt, id). */
  list(query: ListApprovalsQuery): readonly ApprovalRequest[] {
    this.sweep();
    const since = query.since === undefined ? null : Date.parse(query.since);
    return [...this.#records.values()]
      .filter((record) => {
        if (query.state === 'pending' && record.status !== 'pending') return false;
        if (query.state === 'decided' && !DECIDED.has(record.status)) return false;
        if (query.source !== undefined && record.source !== query.source) return false;
        if (query.risk !== undefined && record.risk !== query.risk) return false;
        if (query.tool !== undefined && record.tool !== query.tool) return false;
        if (query.requester !== undefined && record.requester.id !== query.requester) return false;
        if (query.runId !== undefined && record.run?.id !== query.runId) return false;
        if (query.assignee === 'me' && !this.#mine(record)) return false;
        if (since !== null && Date.parse(record.createdAt) < since) return false;
        return true;
      })
      .sort((a, b) => compareKeys([a.createdAt, a.id], [b.createdAt, b.id]));
  }

  #mine(record: ApprovalRequest): boolean {
    return record.assignee === null || record.assignee.id === this.#options.me.id || record.assignee.kind === 'role';
  }

  counts(): ApprovalCounts {
    const pending = this.list({ limit: 1, state: 'pending' });
    return {
      pending: pending.length,
      assignedToMe: pending.filter((record) => this.#mine(record)).length,
      highRisk: pending.filter((record) => !LOW_OR_MEDIUM.has(record.risk)).length,
    };
  }

  #grantFor(tool: string, run: Id | null, conversation: Id | null): Grant | undefined {
    return this.#grants.find(
      (grant) =>
        grant.tool === tool &&
        (grant.scope === 'tool' ||
          (grant.scope === 'session' && grant.within === run) ||
          (grant.scope === 'conversation' && grant.within === conversation)),
    );
  }

  evaluate(body: EvaluateTrustPolicyRequest): TrustEvaluation {
    return evaluateTrust(this.#policies, {
      requester: body.requester,
      tool: body.tool,
      risk: body.risk,
      ...(body.spend === undefined ? {} : { spend: body.spend }),
      at: new Date(body.at ?? this.#iso()),
    });
  }

  /** Files a request; `hash` is `argsHash(body.args)` (computed first: hashing is async, a write is not). */
  create(body: CreateApprovalRequest, hash: string): ApprovalCreated {
    if (body.expiryAction === 'approve' && !isLowRisk(body.risk)) fail(approvalErrors.expiryApprove);
    const verdict = this.evaluate({
      requester: body.requester,
      tool: body.tool,
      risk: body.risk,
      ...(body.spend === undefined ? {} : { spend: body.spend }),
    });
    const grant = this.#grantFor(body.tool, body.run?.id ?? null, body.conversationId ?? null);
    const dryRun = body.mode === 'dry_run' || verdict.outcome === 'dry_run';
    const autoApprove = !dryRun && (verdict.outcome === 'execute' || grant !== undefined);
    const now = this.#options.now();
    const routed = this.#route(body.assignee);
    const decidedBy: ApprovalDecider | null = !autoApprove
      ? null
      : grant !== undefined
        ? { kind: 'grant', id: grant.id, name: null }
        : { kind: 'policy', id: verdict.policyId, name: null };
    const record: ApprovalRequest = {
      id: this.#options.newId(),
      v: APPROVAL_CONTRACT_VERSION,
      tool: body.tool,
      title: body.title,
      reason: body.reason ?? null,
      args: body.args,
      argsHash: hash,
      preview: body.preview,
      risk: body.risk,
      source: body.source,
      requester: body.requester,
      run: body.run ?? null,
      conversationId: body.conversationId ?? null,
      messageId: body.messageId ?? null,
      actions: body.actions ?? DEFAULT_APPROVAL_ACTIONS,
      fields: body.fields ?? null,
      meta: body.meta ?? {},
      mode: dryRun ? 'dry_run' : 'live',
      status: autoApprove ? 'approved' : 'pending',
      assignee: routed,
      createdAt: new Date(now).toISOString(),
      expiresAt: new Date(
        now + (body.expiresInMinutes ?? this.#routing.defaultExpiryMinutes) * MINUTE_MS,
      ).toISOString(),
      expiryAction: body.expiryAction ?? 'reject',
      escalatedAt: null,
      decision:
        decidedBy === null
          ? null
          : this.#decision({
              actionId: DEFAULT_ACTION_IDS.approve,
              effect: 'approve',
              decidedBy,
              approvedArgsHash: hash,
              ...(grant === undefined ? {} : { scope: grant.scope }),
            }),
      execution: null,
      policy: {
        level: verdict.level,
        policyId: verdict.policyId,
        reason: grant !== undefined ? 'grant' : verdict.reason,
      },
    };
    const token = `${this.#options.newId()}${this.#options.newId()}`;
    this.#tokens.set(record.id, token);
    this.#put(record, 'created');
    return { approval: record, executionToken: token };
  }

  /** Routing: the asked assignee, else the user; a delegate takes it while the delegation lasts. */
  #route(asked: ApprovalAssignee | undefined): ApprovalAssignee {
    const assignee = asked ?? this.#options.me;
    const delegate = this.#routing.delegate;
    if (delegate !== null && assignee.id === this.#options.me.id && Date.parse(delegate.until) > this.#options.now()) {
      return delegate.to;
    }
    return assignee;
  }

  /** Decides one request; `editedHash` is `argsHash(body.editedArgs)` when there are edits. */
  respond(id: Id, body: RespondToApprovalRequest, editedHash: string | null = null): ApprovalRequest {
    const record = this.get(id);
    if (record.status !== 'pending') fail(approvalErrors.decided);
    if (record.requester.kind === 'user' && record.requester.id === this.#options.me.id)
      fail(approvalErrors.selfApproval);
    if (body.argsHash !== record.argsHash) fail(approvalErrors.staleArgs);
    const action =
      record.actions.find((candidate) => candidate.id === body.actionId) ?? fail(approvalErrors.unknownAction);
    const scope = body.scope ?? 'once';
    if (scope !== 'once' && !(action.scopes ?? []).includes(scope)) fail(approvalErrors.unknownAction);
    const comment = body.comment?.trim() ?? '';
    if (action.requireComment === true && comment === '') fail(approvalErrors.commentRequired);
    let approvedArgsHash: string | null = null;
    let editedArgs: ApprovalData | null = null;
    if (action.effect === 'approve') {
      if (body.editedArgs !== undefined) {
        if (validateApprovalEdits(record.fields, record.args, body.editedArgs).length > 0)
          fail(approvalErrors.invalidEdit);
        const hash = editedHash ?? fail(approvalErrors.invalidEdit);
        editedArgs = hash === record.argsHash ? null : body.editedArgs;
        approvedArgsHash = hash;
      } else {
        approvedArgsHash = record.argsHash;
      }
      if (scope !== 'once') {
        const within =
          scope === 'session' ? (record.run?.id ?? null) : scope === 'conversation' ? record.conversationId : null;
        this.#grants.push({ id: this.#options.newId(), tool: record.tool, scope, within });
      }
    }
    const me = this.#options.me;
    return this.#put({
      ...record,
      status: action.effect === 'approve' ? 'approved' : 'rejected',
      decision: this.#decision({
        actionId: action.id,
        effect: action.effect,
        scope,
        editedArgs,
        comment: comment === '' ? null : comment,
        payload: body.payload ?? null,
        decidedBy: { kind: 'user', id: me.id, name: me.name },
        approvedArgsHash,
      }),
    });
  }

  respondMany(
    items: readonly { readonly id: Id; readonly argsHash: string }[],
    effect: 'approve' | 'reject',
    comment: string | undefined,
  ): ApprovalBatchResult {
    const results: ApprovalBatchResult['results'][number][] = [];
    for (const item of items) {
      try {
        const record = this.get(item.id);
        if (effect === 'approve' && !isLowRisk(record.risk)) fail(approvalErrors.bulkNotLow);
        const action =
          record.actions.find((candidate) => candidate.effect === effect && candidate.confirm === undefined) ??
          fail(approvalErrors.unknownAction);
        const approval = this.respond(item.id, {
          actionId: action.id,
          argsHash: item.argsHash,
          ...(comment === undefined ? {} : { comment }),
        });
        results.push({ id: item.id, approval, error: null });
      } catch (error) {
        if (!(error instanceof ApiFailure)) throw error;
        results.push({ id: item.id, approval: null, error: { code: error.body.code, message: error.body.message } });
      }
    }
    return { results };
  }

  reassign(id: Id, assignee: ApprovalAssignee): ApprovalRequest {
    const record = this.get(id);
    if (record.status !== 'pending') fail(approvalErrors.decided);
    return this.#put({ ...record, assignee });
  }

  cancel(id: Id): ApprovalRequest {
    const record = this.get(id);
    if (record.status !== 'pending') fail(approvalErrors.decided);
    return this.#put({ ...record, status: 'cancelled' });
  }

  claim(id: Id, token: string, hash: string): ApprovalExecutionClaim {
    const record = this.get(id);
    if (this.#tokens.get(id) !== token) fail(approvalErrors.badToken);
    if (record.mode === 'dry_run') fail(approvalErrors.dryRun);
    if (this.#claimed.has(id)) fail(approvalErrors.alreadyExecuted);
    if (record.status !== 'approved' || record.decision === null) fail(approvalErrors.notApproved);
    if (record.decision?.approvedArgsHash !== hash) fail(approvalErrors.staleArgs);
    this.#claimed.add(id);
    const approval = this.#put({
      ...record,
      status: 'running',
      execution: { status: 'running', startedAt: this.#iso(), finishedAt: null, result: null, error: null },
    });
    return { approval, args: record.decision?.editedArgs ?? record.args };
  }

  complete(id: Id, body: CompleteApprovalExecutionRequest): ApprovalRequest {
    const record = this.get(id);
    if (this.#tokens.get(id) !== body.executionToken) fail(approvalErrors.badToken);
    if (record.status !== 'running' || record.execution === null) fail(approvalErrors.notApproved);
    return this.#put({
      ...record,
      status: body.status,
      execution: {
        status: body.status,
        startedAt: record.execution?.startedAt ?? this.#iso(),
        finishedAt: this.#iso(),
        result: body.result ?? null,
        error: body.error ?? null,
      },
    });
  }

  policies(): readonly TrustPolicy[] {
    return this.#policies;
  }

  createPolicy(body: CreateTrustPolicyRequest): TrustPolicy {
    const policy: TrustPolicy = {
      id: this.#options.newId(),
      scope: body.scope,
      subject: body.subject,
      level: body.level,
      toolOverrides: body.toolOverrides ?? [],
      spendCap: body.spendCap ?? null,
      rateCap: body.rateCap ?? null,
      quietHours: body.quietHours ?? null,
      updatedAt: this.#iso(),
    };
    this.#policies = [...this.#policies, policy];
    return policy;
  }

  updatePolicy(id: Id, body: UpdateTrustPolicyRequest): TrustPolicy {
    const current = this.#policies.find((policy) => policy.id === id) ?? fail(approvalErrors.policyNotFound);
    const next: TrustPolicy = { ...current, ...body, updatedAt: this.#iso() };
    this.#policies = this.#policies.map((policy) => (policy.id === id ? next : policy));
    return next;
  }

  deletePolicy(id: Id): null {
    if (!this.#policies.some((policy) => policy.id === id)) fail(approvalErrors.policyNotFound);
    this.#policies = this.#policies.filter((policy) => policy.id !== id);
    return null;
  }

  routing(): ApprovalRouting {
    return this.#routing;
  }

  updateRouting(body: UpdateApprovalRoutingRequest): ApprovalRouting {
    this.#routing = { ...this.#routing, ...body };
    return this.#routing;
  }
}
