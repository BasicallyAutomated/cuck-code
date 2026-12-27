/**
 * The approvals API: approval requests as first-class records (any source files them: agents and background runs,
 * automations, the mail send gate, the coding tool host, plugins), decisions bound to the arguments' hash, execute-once
 * claims, the trust policies that decide what is asked at all, and routing (assignee, escalation, delegation, expiry).
 * The record type and the chat part are ./approval-requests.ts; the policy engine is ./approvals-policy.ts (shared by
 * the mock and the reference server). Backend checklist: docs/recipes/connect-an-approvals-backend.md.
 *
 * Every write here is enforced by the server, never by the client: the client only hides buttons.
 */
import type { CursorPage, Id, IsoTimestamp, PageQuery } from './common.ts';
import { defineApi, endpoint, type RequestOptions } from './define.ts';
import type { HandBackPart, RunHandBackRequest } from './hand-backs.ts';
import type {
  ApprovalActionDef,
  ApprovalAssignee,
  ApprovalData,
  ApprovalEffect,
  ApprovalFieldsSchema,
  ApprovalMode,
  ApprovalPreview,
  ApprovalRequest,
  ApprovalRequester,
  ApprovalRisk,
  ApprovalRun,
  ApprovalScope,
  TrustLevel,
  TrustReason,
} from './approval-requests.ts';

/** Which records a list shows: still `pending`, already `decided` (the history: every other status), or `all`. */
export type ApprovalListState = 'pending' | 'decided' | 'all';

/** The center's filters. Each is exact; absent = any. */
export interface ListApprovalsQuery extends PageQuery {
  readonly state?: ApprovalListState;
  readonly source?: string;
  readonly risk?: ApprovalRisk;
  readonly tool?: string;
  /** The requester's id (an agent, a model, an automation). */
  readonly requester?: string;
  readonly runId?: Id;
  /** `me`: assigned to the signed-in user (or a role they hold); `anyone`: every record they may see. */
  readonly assignee?: 'me' | 'anyone';
  /** Only records created at or after this instant ("age"). */
  readonly since?: IsoTimestamp;
}

/** The rail's count and the center's summary. */
export interface ApprovalCounts {
  /** Pending requests the user may decide. */
  readonly pending: number;
  /** Of those, assigned to the user (or a role they hold). */
  readonly assignedToMe: number;
  /** Of those, `high` or `critical` (or an unknown level). */
  readonly highRisk: number;
}

/**
 * Files a request. The server evaluates the trust policies first: the answer may already be decided (`autonomous`
 * policy or an "always" grant: `approved`), proposed only (`dry_run` policy: `mode: 'dry_run'`), or pending.
 */
export interface CreateApprovalRequest {
  readonly tool: string;
  readonly title: string;
  readonly reason?: string;
  readonly args: ApprovalData;
  readonly preview: ApprovalPreview;
  readonly risk: ApprovalRisk;
  readonly source: string;
  readonly requester: ApprovalRequester;
  readonly run?: ApprovalRun;
  readonly conversationId?: Id;
  readonly messageId?: Id;
  /** Absent: DEFAULT_APPROVAL_ACTIONS. */
  readonly actions?: readonly ApprovalActionDef[];
  readonly fields?: ApprovalFieldsSchema;
  readonly meta?: ApprovalData;
  /** Ask for a dry run whatever the policy says (a policy can force `dry_run`, never undo it). */
  readonly mode?: ApprovalMode;
  /** Absent: routing's default (the requester's owner, else the user filing it). */
  readonly assignee?: ApprovalAssignee;
  /** Minutes until it expires; absent: routing's `defaultExpiryMinutes`. */
  readonly expiresInMinutes?: number;
  /** Absent: reject. `approve` is refused unless the risk is `low`. */
  readonly expiryAction?: ApprovalEffect;
  /** A spend the action makes, for the policies' spend caps (micro-units of `currency`). */
  readonly spend?: { readonly amountMicros: number; readonly currency: string };
}

/**
 * The answer to filing a request: the record, and the execute-once token, which only the requester ever sees (the
 * server keeps its hash). Executing needs it, so a reviewer can approve but never run the action themselves.
 */
export interface ApprovalCreated {
  readonly approval: ApprovalRequest;
  readonly executionToken: string;
}

/** A decision. `argsHash` is the hash of the arguments the person saw: a stale one answers `conflict`. */
export interface RespondToApprovalRequest {
  readonly actionId: string;
  readonly argsHash: string;
  /** Absent: `once`. Must be one the action offers. */
  readonly scope?: ApprovalScope;
  /** The arguments as edited (validated against `fields`); approving runs exactly these. */
  readonly editedArgs?: ApprovalData;
  readonly comment?: string;
  readonly payload?: ApprovalData;
}

/** One decision for several requests (bulk approve is refused for anything but `low` risk). */
export interface RespondToApprovalsRequest {
  readonly items: readonly { readonly id: Id; readonly argsHash: string }[];
  /** `approve` or `reject` (each request's action with that effect and id). */
  readonly effect: ApprovalEffect;
  readonly comment?: string;
}

/** Each request's outcome: the updated record, or why it was refused (an error code and message). */
export interface ApprovalBatchResult {
  readonly results: readonly {
    readonly id: Id;
    readonly approval: ApprovalRequest | null;
    readonly error: { readonly code: string; readonly message: string } | null;
  }[];
}

export interface ReassignApprovalRequest {
  readonly assignee: ApprovalAssignee;
}

/** The requester claims the execution of an approved request: once, with its token and the approved args' hash. */
export interface ClaimApprovalExecutionRequest {
  readonly executionToken: string;
  readonly argsHash: string;
}

/** What the executor runs: exactly the approved arguments. */
export interface ApprovalExecutionClaim {
  readonly approval: ApprovalRequest;
  readonly args: ApprovalData;
}

/** The executor reports the outcome (with the same token). */
export interface CompleteApprovalExecutionRequest {
  readonly executionToken: string;
  readonly status: 'done' | 'failed';
  readonly result?: string;
  readonly error?: string;
}

/** What a trust policy applies to: everything (`default`), or one model, agent, assistant, automation, tool or plugin. */
export interface TrustSubject {
  readonly kind: 'default' | 'model' | 'agent' | 'assistant' | 'automation' | 'tool' | 'plugin';
  /** The subject's id (null for `default`). */
  readonly id: string | null;
  /** Its display name (data). */
  readonly name: string | null;
}

/** A tool that gets its own level under a policy. */
export interface TrustToolOverride {
  readonly tool: string;
  readonly level: TrustLevel;
}

/** Above this spend (per action) the action is asked, whatever the level. */
export interface TrustSpendCap {
  readonly amountMicros: number;
  readonly currency: string;
}

/** More than `count` actions in `perMinutes` and the rest are asked. */
export interface TrustRateCap {
  readonly count: number;
  readonly perMinutes: number;
}

/** During these hours (in `timeZone`, `HH:MM`, may wrap midnight) nothing runs unasked. */
export interface TrustQuietHours {
  readonly start: string;
  readonly end: string;
  readonly timeZone: string;
}

/**
 * A trust policy: how much a subject may do unasked.
 *  - `autonomous`: runs without asking; `ask_risky`: asks unless the risk is `low`; `ask_all`: asks every time;
 *  - `dry_run`: proposes only, never executes (people review what it WOULD do).
 * Organisation policies (`scope: 'org'`, the defaults) apply to everyone; a user's own (`scope: 'user'`) override
 * them for that user. The coding permission modes are one source of policies (approvals-policy.ts ›
 * PERMISSION_MODE_LEVELS).
 */
export interface TrustPolicy {
  readonly id: Id;
  readonly scope: 'org' | 'user';
  readonly subject: TrustSubject;
  readonly level: TrustLevel;
  readonly toolOverrides: readonly TrustToolOverride[];
  readonly spendCap: TrustSpendCap | null;
  readonly rateCap: TrustRateCap | null;
  readonly quietHours: TrustQuietHours | null;
  readonly updatedAt: IsoTimestamp;
}

export interface TrustPolicyList {
  readonly policies: readonly TrustPolicy[];
  /** Whether the user may change the organisation's policies (else only their own). */
  readonly canEditOrg: boolean;
}

export interface CreateTrustPolicyRequest {
  readonly scope: 'org' | 'user';
  readonly subject: TrustSubject;
  readonly level: TrustLevel;
  readonly toolOverrides?: readonly TrustToolOverride[];
  readonly spendCap?: TrustSpendCap | null;
  readonly rateCap?: TrustRateCap | null;
  readonly quietHours?: TrustQuietHours | null;
}

export interface UpdateTrustPolicyRequest {
  readonly level?: TrustLevel;
  readonly toolOverrides?: readonly TrustToolOverride[];
  readonly spendCap?: TrustSpendCap | null;
  readonly rateCap?: TrustRateCap | null;
  readonly quietHours?: TrustQuietHours | null;
}

/** What would happen to an action: the "test a policy" panel, and an agent that checks before it acts. */
export interface EvaluateTrustPolicyRequest {
  readonly requester: ApprovalRequester;
  readonly tool: string;
  readonly risk: ApprovalRisk;
  readonly spend?: { readonly amountMicros: number; readonly currency: string };
  /** The instant to evaluate at (quiet hours); absent: now. */
  readonly at?: IsoTimestamp;
}

/** `execute`: runs unasked; `ask`: a pending request; `dry_run`: proposed only. */
export type TrustOutcome = 'execute' | 'ask' | 'dry_run';

export interface TrustEvaluation {
  readonly outcome: TrustOutcome;
  readonly level: TrustLevel;
  readonly policyId: Id | null;
  readonly reason: TrustReason;
}

/**
 * The user's routing: who decides by default, escalation, delegation while away, expiry, and whether a low-risk
 * request may be approved in one tap (from a notification or the phone's quick review; medium and higher always need
 * the request opened, and high needs a recent sign-in).
 */
export interface ApprovalRouting {
  /** Escalate a pending request after this many minutes (null: never). */
  readonly escalateAfterMinutes: number | null;
  /** Who it escalates to (null: nobody, it just waits). */
  readonly escalateTo: ApprovalAssignee | null;
  /** Hand new requests to someone else until `until` (away). */
  readonly delegate: { readonly to: ApprovalAssignee; readonly until: IsoTimestamp } | null;
  /** Minutes a new request waits before it expires (when the request does not say). */
  readonly defaultExpiryMinutes: number;
  readonly lowRiskOneTap: boolean;
}

export type UpdateApprovalRoutingRequest = {
  readonly [K in keyof ApprovalRouting]?: ApprovalRouting[K];
};

/** The realtime resources approvals change (`resource.changed`): one record, and any list or count. */
export const approvalResource = (approvalId: Id): string => `approval:${approvalId}`;
export const APPROVALS_RESOURCE = 'approvals';
/** The notification subject kind of an approval request (its deep link: `approval/<id>`). */
export const APPROVAL_SUBJECT_KIND = 'approval';

// @gen:types

export const approvalsApi = defineApi({
  endpoints: {
    /** Ascending by (createdAt, id) like every collection; the center shows the oldest pending first. */
    listApprovals: endpoint.get('/v1/approvals').query<ListApprovalsQuery>().returns<CursorPage<ApprovalRequest>>(),
    getApprovalCounts: endpoint.get('/v1/approvals/counts').returns<ApprovalCounts>(),
    createApproval: endpoint.post('/v1/approvals').body<CreateApprovalRequest>().returns<ApprovalCreated>(),
    getApproval: endpoint.get('/v1/approvals/:approvalId').returns<ApprovalRequest>(),
    /**
     * Decides one request. Refused: by the session that filed it (`forbidden`), on a stale `argsHash` or a decided
     * request (`conflict`), without a comment the action requires or with invalid edits (`validation`), and for
     * `high`/`critical` without a recent sign-in (`reauth_required`).
     */
    respondToApproval: endpoint
      .post('/v1/approvals/:approvalId/decision')
      .body<RespondToApprovalRequest>()
      .returns<ApprovalRequest>(),
    respondToApprovals: endpoint
      .post('/v1/approvals/decisions')
      .body<RespondToApprovalsRequest>()
      .returns<ApprovalBatchResult>(),
    reassignApproval: endpoint
      .post('/v1/approvals/:approvalId/assignee')
      .body<ReassignApprovalRequest>()
      .returns<ApprovalRequest>(),
    /** The requester withdraws a pending request. */
    cancelApproval: endpoint.post('/v1/approvals/:approvalId/cancel').returns<ApprovalRequest>(),
    /** Once per request: a second claim, a dry run, a wrong token or a different args hash is refused. */
    claimApprovalExecution: endpoint
      .post('/v1/approvals/:approvalId/execution')
      .body<ClaimApprovalExecutionRequest>()
      .returns<ApprovalExecutionClaim>(),
    completeApprovalExecution: endpoint
      .post('/v1/approvals/:approvalId/result')
      .body<CompleteApprovalExecutionRequest>()
      .returns<ApprovalRequest>(),
    listTrustPolicies: endpoint.get('/v1/approval-policies').returns<TrustPolicyList>(),
    createTrustPolicy: endpoint.post('/v1/approval-policies').body<CreateTrustPolicyRequest>().returns<TrustPolicy>(),
    updateTrustPolicy: endpoint
      .patch('/v1/approval-policies/:policyId')
      .body<UpdateTrustPolicyRequest>()
      .returns<TrustPolicy>(),
    deleteTrustPolicy: endpoint.delete('/v1/approval-policies/:policyId').returns<null>(),
    evaluateTrustPolicy: endpoint
      .post('/v1/approval-policies/evaluate')
      .body<EvaluateTrustPolicyRequest>()
      .returns<TrustEvaluation>(),
    getApprovalRouting: endpoint.get('/v1/approval-routing').returns<ApprovalRouting>(),
    updateApprovalRouting: endpoint
      .patch('/v1/approval-routing')
      .body<UpdateApprovalRoutingRequest>()
      .returns<ApprovalRouting>(),
    /** A hand-back card as it stands (A2.42; ./hand-backs.ts). */
    getHandBack: endpoint.get('/v1/hand-backs/:handBackId').returns<HandBackPart>(),
    /**
     * Run: the one-time approval of exactly the offered command, then the run. Refused (`conflict`) once it has run
     * and for any other command or hash: a changed command needs a fresh hand-back. Audited either way.
     */
    runHandBack: endpoint.post('/v1/hand-backs/:handBackId/run').body<RunHandBackRequest>().returns<HandBackPart>(),
    // @gen:endpoints
  },
  client: ({ request }) => ({
    listApprovals: (query: ListApprovalsQuery, options?: RequestOptions) =>
      request('listApprovals', { query }, options),
    getApprovalCounts: (options?: RequestOptions) => request('getApprovalCounts', {}, options),
    createApproval: (body: CreateApprovalRequest, options?: RequestOptions) =>
      request('createApproval', { body }, options),
    getApproval: (approvalId: Id, options?: RequestOptions) =>
      request('getApproval', { path: { approvalId } }, options),
    respondToApproval: (approvalId: Id, body: RespondToApprovalRequest, options?: RequestOptions) =>
      request('respondToApproval', { path: { approvalId }, body }, options),
    respondToApprovals: (body: RespondToApprovalsRequest, options?: RequestOptions) =>
      request('respondToApprovals', { body }, options),
    reassignApproval: (approvalId: Id, body: ReassignApprovalRequest, options?: RequestOptions) =>
      request('reassignApproval', { path: { approvalId }, body }, options),
    cancelApproval: (approvalId: Id, options?: RequestOptions) =>
      request('cancelApproval', { path: { approvalId } }, options),
    claimApprovalExecution: (approvalId: Id, body: ClaimApprovalExecutionRequest, options?: RequestOptions) =>
      request('claimApprovalExecution', { path: { approvalId }, body }, options),
    completeApprovalExecution: (approvalId: Id, body: CompleteApprovalExecutionRequest, options?: RequestOptions) =>
      request('completeApprovalExecution', { path: { approvalId }, body }, options),
    listTrustPolicies: (options?: RequestOptions) => request('listTrustPolicies', {}, options),
    createTrustPolicy: (body: CreateTrustPolicyRequest, options?: RequestOptions) =>
      request('createTrustPolicy', { body }, options),
    updateTrustPolicy: (policyId: Id, body: UpdateTrustPolicyRequest, options?: RequestOptions) =>
      request('updateTrustPolicy', { path: { policyId }, body }, options),
    deleteTrustPolicy: (policyId: Id, options?: RequestOptions) =>
      request('deleteTrustPolicy', { path: { policyId } }, options),
    evaluateTrustPolicy: (body: EvaluateTrustPolicyRequest, options?: RequestOptions) =>
      request('evaluateTrustPolicy', { body }, options),
    getApprovalRouting: (options?: RequestOptions) => request('getApprovalRouting', {}, options),
    updateApprovalRouting: (body: UpdateApprovalRoutingRequest, options?: RequestOptions) =>
      request('updateApprovalRouting', { body }, options),
    getHandBack: (handBackId: Id, options?: RequestOptions) =>
      request('getHandBack', { path: { handBackId } }, options),
    runHandBack: (handBackId: Id, body: RunHandBackRequest, options?: RequestOptions) =>
      request('runHandBack', { path: { handBackId }, body }, options),
    // @gen:client
  }),
});
