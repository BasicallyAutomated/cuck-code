/**
 * Approvals: filing a request (trust evaluation, "always" grants, routing, the execute-once token), deciding it (the
 * hash the person saw, the action and scope it offers, edits checked against its form, no self-approval, a recent
 * sign-in for high risk), executing it exactly once, and the trust policies and routing behind all of it. Handlers
 * run in the request's tenant transaction (row-level security: the current organisation); the expiry and escalation
 * jobs run on the system handle across organisations.
 *
 * Local mode (SQLite, docs/architecture/local-mode.md): an organisation's members file and answer its cards. An
 * assignee is a member or one of the fixed roles (`org_members`, accounts phase 2b; `ROLE_NAMES`), and a person's
 * fixed "session" (the machine, LOCAL_SESSION_ID) is not recorded as the filing session, so the person can
 * answer what their agents asked. One connection serialises every transaction (SQLite).
 *
 * The rules are the contract's (docs/api-contract.md › Approvals); the trust engine and the edit validator are the
 * contract's own pure functions (src/api/contract/approvals-policy.ts, approval-validate.ts), so the mock, this
 * server and the client's "what would happen" panel cannot disagree.
 */
import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { sql, type Expression, type ExpressionBuilder, type Kysely, type SqlBool } from 'kysely';
import {
  APPROVAL_CONTRACT_VERSION,
  APPROVAL_SUBJECT_KIND,
  APPROVALS_RESOURCE,
  approvalResource,
  canonicalArgs,
  DEFAULT_APPROVAL_ACTIONS,
  evaluateTrust,
  governingPolicy,
  isLowRisk,
  validateApprovalEdits,
  type ApprovalAssignee,
  type ApprovalBatchResult,
  type ApprovalCounts,
  type ApprovalCreated,
  type ApprovalData,
  type ApprovalDecider,
  type ApprovalDecision,
  type ApprovalExecutionClaim,
  type ApprovalRequest,
  type ApprovalRequester,
  type ApprovalRouting,
  type AuditAction,
  type AuditTargetKind,
  type BuiltInRoleId,
  type ClaimApprovalExecutionRequest,
  type CompleteApprovalExecutionRequest,
  type CreateApprovalRequest,
  type CreateTrustPolicyRequest,
  type CursorPage,
  type EvaluateTrustPolicyRequest,
  type ListApprovalsQuery,
  type RespondToApprovalRequest,
  type RespondToApprovalsRequest,
  type TrustAction,
  type TrustEvaluation,
  type TrustPolicy,
  type TrustPolicyList,
  type TrustSubject,
  type UpdateApprovalRoutingRequest,
  type UpdateTrustPolicyRequest,
} from '../../../src/api/contract/index.ts';
import { orgMemberIds } from '../../core/auth/person.ts';
import { can, requireRecentAuth, type Principal } from '../../core/auth/principal.ts';
import type { CoreTables } from '../../core/db/database.ts';
import { keysetPage } from '../../core/db/paging.ts';
import { conflict, forbidden, HttpError, notFound, validation } from '../../core/errors.ts';
import { isUuid } from '../../core/ids.ts';
import { enqueue } from '../../core/jobs/queue.ts';
import type { AppServices } from '../../core/module.ts';
import { LOCAL_SESSION_ID } from '../auth/local.ts';
import type { IdentityTables } from '../../core/db/identity.ts';
import {
  approvalsDb,
  json,
  jsonOrNull,
  toApproval,
  toPolicy,
  toRouting,
  type ApprovalRow,
  type ApprovalsDb,
  type ApprovalsTables,
} from './repo.ts';

export const EXPIRE_JOB = 'approvals.expire';
export const ESCALATE_JOB = 'approvals.escalate';

const MINUTE_MS = 60_000;
/** Approving these needs no recent sign-in; anything else (high, critical, a level of your own) does. */
const REAUTH_FREE_RISKS: ReadonlySet<string> = new Set(['low', 'medium']);
/** A sweep's batch: a fuller one asks for another run at once. */
const SWEEP_BATCH = 500;

type Schema = CoreTables & IdentityTables & ApprovalsTables;
type RequestsBuilder = ExpressionBuilder<Schema, 'approval_requests'>;

/** The audit log's words for approvals (the contract's `AUDIT_ACTIONS`, src/api/contract/admin.ts). */
const AUDIT = {
  requested: 'approval.requested',
  decided: 'approval.decided',
  reassigned: 'approval.reassigned',
  cancelled: 'approval.cancelled',
  executed: 'approval.executed',
  completed: 'approval.completed',
  expired: 'approval.expired',
  escalated: 'approval.escalated',
  policyCreated: 'trustPolicy.created',
  policyUpdated: 'trustPolicy.updated',
  policyDeleted: 'trustPolicy.deleted',
  routingUpdated: 'approval.routingUpdated',
} as const satisfies Readonly<Record<string, AuditAction>>;

/** The rules a mutant breaks (the proof: server/features/realtime/verify-local-realtime-approvals.test.ts). */
export interface ApprovalRules {
  /** A request is decided once: a second answer is refused and the first one stands. */
  readonly decideOnce: boolean;
}

export const APPROVAL_RULES: ApprovalRules = { decideOnce: true };

const RULES = new WeakMap<AppServices, ApprovalRules>();

/** Test seam (the proof's mutant): the app never sets it, so the routes run APPROVAL_RULES. */
export function setApprovalRules(services: AppServices, rules: ApprovalRules | null): void {
  if (rules === null) RULES.delete(services);
  else RULES.set(services, rules);
}

const rulesOf = (services: AppServices): ApprovalRules => RULES.get(services) ?? APPROVAL_RULES;

export const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex');
/** `argsHash`: sha256 hex of the canonical arguments. */
export const hashArgs = (args: unknown): string => sha256(canonicalArgs(args));

/** Who is asking, in which organisation, and whether they administer it (`org.manage`: sees and decides all). */
export interface Viewer {
  readonly principal: Principal;
  readonly userId: string;
  readonly orgId: string;
  readonly roleId: string;
  readonly admin: boolean;
}

export function viewerOf(principal: Principal): Viewer {
  const org = principal.org;
  if (org === null) throw forbidden('No current organisation.');
  return {
    principal,
    userId: principal.userId,
    orgId: org.id,
    roleId: org.roleId,
    admin: can(principal, 'org.manage'),
  };
}

const assignedTo = (eb: RequestsBuilder, viewer: Viewer): Expression<SqlBool> =>
  eb.or([
    eb.and([eb('assignee_kind', '=', 'user'), eb('assignee_id', '=', viewer.userId)]),
    eb.and([eb('assignee_kind', '=', 'role'), eb('assignee_id', '=', viewer.roleId)]),
    eb('assignee_kind', 'is', null),
  ]);

/** The requests a member may see: filed by them, for their agents, assigned to them or their role (admins: all). */
const visibleTo =
  (viewer: Viewer) =>
  (eb: RequestsBuilder): Expression<SqlBool> =>
    viewer.admin
      ? sql<SqlBool>`true`
      : eb.or([eb('created_by', '=', viewer.userId), eb('owner_id', '=', viewer.userId), assignedTo(eb, viewer)]);

function isAssignedTo(row: ApprovalRow, viewer: Viewer): boolean {
  const assignee = row.assignee;
  if (assignee === null) return true;
  return assignee.kind === 'user' ? assignee.id === viewer.userId : assignee.id === viewer.roleId;
}

/** Who may decide (and reassign): the assignee (or someone holding its role), the requester's owner, an admin. */
const mayDecide = (row: ApprovalRow, viewer: Viewer): boolean =>
  viewer.admin || isAssignedTo(row, viewer) || row.owner_id === viewer.userId || row.created_by === viewer.userId;

async function load(db: ApprovalsDb, viewer: Viewer, id: string, _lock = false): Promise<ApprovalRow> {
  if (!isUuid(id)) throw notFound('The approval request');
  const query = db.selectFrom('approval_requests').selectAll().where('id', '=', id).where(visibleTo(viewer));
  const row = await query.executeTakeFirst();
  if (row === undefined) throw notFound('The approval request');
  return row;
}

// ── Events ─────────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * An organisation's fixed roles (accounts phase 2b: `org_members`, the contract's BUILT_IN_ROLE_PERMISSIONS), with the
 * name an assignee stores. A role assignee stands for the organisation's members holding it (the first person, in
 * their personal organisation, is its owner: ../auth/local-migrations/0003_people_orgs.sql).
 */
const ROLE_NAMES: Readonly<Record<BuiltInRoleId, string>> = {
  owner: 'Owner',
  admin: 'Admin',
  member: 'Member',
  guest: 'Guest',
};
const isRole = (id: string): id is BuiltInRoleId => Object.hasOwn(ROLE_NAMES, id);

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- a type: $extendTables<T> needs a Record
type MemberTables = {
  org_members: { org_id: string; user_id: string; role_id: string };
  users: { disabled_at: Date | null };
};

/** The users an assignee stands for in `orgId`: the user, or the organisation's members holding the role it names. */
async function usersOf(db: ApprovalsDb, orgId: string, assignee: ApprovalAssignee | null): Promise<readonly string[]> {
  if (assignee === null) return [];
  if (assignee.kind === 'user') return isUuid(assignee.id) ? [assignee.id] : [];
  return isRole(assignee.id) ? orgMemberIds(db, orgId, [assignee.id]) : [];
}

/** `resource.changed` for the request and every list, to whoever filed it, owns its requester or decides it. */
async function announce(db: ApprovalsDb, services: AppServices, row: ApprovalRow): Promise<void> {
  const users = new Set([row.created_by, ...(await usersOf(db, row.org_id, row.assignee))]);
  if (row.owner_id !== null && isUuid(row.owner_id)) users.add(row.owner_id);
  const audience = { users: [...users], org: row.org_id };
  await services.hooks.publishRealtime(db, audience, { type: 'resource.changed', resource: approvalResource(row.id) });
  await services.hooks.publishRealtime(db, audience, { type: 'resource.changed', resource: APPROVALS_RESOURCE });
}

/** Tells the assignee (each member of a role) a request waits for them; it opens `approval/<id>`. */
async function notifyAssignee(
  db: ApprovalsDb,
  services: AppServices,
  row: ApprovalRow,
  title: string,
  actorId: string | null,
): Promise<void> {
  for (const userId of await usersOf(db, row.org_id, row.assignee)) {
    await services.hooks.notify(db, {
      userId,
      orgId: row.org_id,
      kind: 'review',
      title,
      body: row.title,
      ...(actorId === null ? {} : { actorId }),
      subject: { kind: APPROVAL_SUBJECT_KIND, id: row.id },
    });
  }
}

async function audit(
  db: ApprovalsDb,
  services: AppServices,
  entry: {
    readonly orgId: string;
    readonly action: (typeof AUDIT)[keyof typeof AUDIT];
    readonly actor: { readonly id: string; readonly name: string };
    readonly target: Extract<AuditTargetKind, 'approval' | 'trustPolicy'>;
    readonly targetId: string;
    readonly targetLabel: string;
    readonly ip?: string | null;
    readonly details?: Readonly<Record<string, unknown>>;
  },
): Promise<void> {
  await services.hooks.recordAudit(db, {
    orgId: entry.orgId,
    action: entry.action,
    actorId: entry.actor.id,
    actorName: entry.actor.name,
    targetKind: entry.target,
    targetId: entry.targetId,
    targetLabel: entry.targetLabel,
    ipAddress: entry.ip ?? null,
    ...(entry.details === undefined ? {} : { details: entry.details }),
  });
}

const actorOf = (viewer: Viewer) => ({ id: viewer.userId, name: viewer.principal.displayName });
const SYSTEM_ACTOR = { id: 'system', name: 'System' } as const;

/** Queues `type` at `at` (rounded up to the minute: requests due together share one run). */
export async function scheduleSweep(db: Kysely<CoreTables>, type: string, at: Date): Promise<void> {
  const minute = Math.ceil(at.getTime() / MINUTE_MS) * MINUTE_MS;
  await enqueue(db, type, {}, { runAt: new Date(minute), dedupeKey: `${type}:${String(minute)}` });
}

// ── Reading ────────────────────────────────────────────────────────────────────────────────────────────────────

export async function listApprovals(
  db: ApprovalsDb,
  viewer: Viewer,
  query: ListApprovalsQuery,
): Promise<CursorPage<ApprovalRequest>> {
  return keysetPage(
    query,
    [
      { ref: 'created_at', kind: 'timestamp' },
      { ref: 'id', kind: 'uuid' },
    ],
    (slice) => {
      let select = db.selectFrom('approval_requests').selectAll().where(visibleTo(viewer)).where(slice.where);
      if (query.state === 'pending') select = select.where('status', '=', 'pending');
      if (query.state === 'decided') select = select.where('status', '!=', 'pending');
      if (query.source !== undefined) select = select.where('source', '=', query.source);
      if (query.risk !== undefined) select = select.where('risk', '=', query.risk);
      if (query.tool !== undefined) select = select.where('tool', '=', query.tool);
      if (query.requester !== undefined) select = select.where('requester_id', '=', query.requester);
      if (query.runId !== undefined) select = select.where('run_id', '=', query.runId);
      if (query.since !== undefined) select = select.where('created_at', '>=', new Date(query.since));
      if (query.assignee === 'me') select = select.where((eb) => assignedTo(eb, viewer));
      return select.orderBy(slice.order).limit(slice.limit).execute();
    },
    (row) => [row.created_at, row.id],
    toApproval,
  );
}

export async function getApproval(db: ApprovalsDb, viewer: Viewer, id: string): Promise<ApprovalRequest> {
  return toApproval(await load(db, viewer, id));
}

export async function countApprovals(db: ApprovalsDb, viewer: Viewer): Promise<ApprovalCounts> {
  const rows = await db
    .selectFrom('approval_requests')
    .selectAll()
    .where(visibleTo(viewer))
    .where('status', '=', 'pending')
    .execute();
  return {
    pending: rows.length,
    assignedToMe: rows.filter((row) => isAssignedTo(row, viewer)).length,
    highRisk: rows.filter((row) => !REAUTH_FREE_RISKS.has(row.risk)).length,
  };
}

// ── Policies ───────────────────────────────────────────────────────────────────────────────────────────────────

/** Every policy the viewer is under: the organisation's and their own (row-level security selects exactly those). */
async function policiesOf(db: ApprovalsDb): Promise<TrustPolicy[]> {
  const rows = await db.selectFrom('trust_policies').selectAll().orderBy('scope').orderBy('updated_at').execute();
  return rows.map(toPolicy);
}

/** How many actions `requester` ran unasked (a policy approved them) in the governing rate cap's window. */
async function recentUnasked(
  db: ApprovalsDb,
  services: AppServices,
  policies: readonly TrustPolicy[],
  action: TrustAction,
): Promise<number> {
  const rateCap = governingPolicy(policies, action)?.rateCap ?? null;
  if (rateCap === null) return 0;
  const since = new Date(services.now().getTime() - rateCap.perMinutes * MINUTE_MS);
  const row = await db
    .selectFrom('approval_requests')
    .select((eb) => eb.fn.countAll<string>().as('count'))
    .where('requester_id', '=', action.requester.id)
    .where('created_at', '>=', since)
    .where(sql<SqlBool>`decision->'decidedBy'->>'kind' = 'policy'`)
    .executeTakeFirstOrThrow();
  return Number(row.count);
}

async function evaluateFor(
  db: ApprovalsDb,
  services: AppServices,
  input: {
    readonly requester: ApprovalRequester;
    readonly tool: string;
    readonly risk: string;
    readonly spend?: { readonly amountMicros: number; readonly currency: string };
    readonly at: Date;
  },
): Promise<TrustEvaluation> {
  const policies = await policiesOf(db);
  const action: TrustAction = {
    requester: input.requester,
    tool: input.tool,
    risk: input.risk,
    at: input.at,
    ...(input.spend === undefined ? {} : { spend: input.spend }),
  };
  const recentCount = await recentUnasked(db, services, policies, action);
  return evaluateTrust(policies, { ...action, recentCount });
}

export async function evaluatePolicy(
  db: ApprovalsDb,
  services: AppServices,
  body: EvaluateTrustPolicyRequest,
): Promise<TrustEvaluation> {
  return evaluateFor(db, services, {
    requester: body.requester,
    tool: body.tool,
    risk: body.risk,
    at: body.at === undefined ? services.now() : new Date(body.at),
    ...(body.spend === undefined ? {} : { spend: body.spend }),
  });
}

export async function listPolicies(db: ApprovalsDb, viewer: Viewer): Promise<TrustPolicyList> {
  return { policies: await policiesOf(db), canEditOrg: viewer.admin };
}

function checkSubject(subject: TrustSubject): void {
  if (subject.kind === 'default' && subject.id !== null) throw validation('A default policy names no subject id.');
  if (subject.kind !== 'default' && subject.id === null) throw validation('A policy subject needs an id.');
}

export async function createPolicy(
  db: ApprovalsDb,
  services: AppServices,
  viewer: Viewer,
  body: CreateTrustPolicyRequest,
  ip: string,
): Promise<TrustPolicy> {
  if (body.scope === 'org' && !viewer.admin) throw forbidden("Missing the 'org.manage' permission.");
  checkSubject(body.subject);
  const row = await db
    .insertInto('trust_policies')
    .values({
      id: randomUUID(),
      org_id: viewer.orgId,
      scope: body.scope,
      user_id: body.scope === 'user' ? viewer.userId : null,
      subject: json(body.subject),
      level: body.level,
      tool_overrides: json(body.toolOverrides ?? []),
      spend_cap: jsonOrNull(body.spendCap ?? null),
      rate_cap: jsonOrNull(body.rateCap ?? null),
      quiet_hours: jsonOrNull(body.quietHours ?? null),
      updated_at: services.now(),
    })
    .returningAll()
    .executeTakeFirstOrThrow();
  const policy = toPolicy(row);
  await audit(db, services, {
    orgId: viewer.orgId,
    action: AUDIT.policyCreated,
    actor: actorOf(viewer),
    target: 'trustPolicy',
    targetId: policy.id,
    targetLabel: policy.subject.name ?? policy.subject.id ?? policy.subject.kind,
    ip,
    details: { scope: policy.scope, subject: policy.subject, level: policy.level },
  });
  return policy;
}

/** A policy the viewer may change: their own, or (with `org.manage`) the organisation's. */
async function ownedPolicy(db: ApprovalsDb, viewer: Viewer, id: string) {
  if (!isUuid(id)) throw notFound('The trust policy');
  const row = await db.selectFrom('trust_policies').selectAll().where('id', '=', id).executeTakeFirst();
  if (row === undefined) throw notFound('The trust policy');
  if (row.scope === 'org' && !viewer.admin) throw forbidden("Missing the 'org.manage' permission.");
  return row;
}

export async function updatePolicy(
  db: ApprovalsDb,
  services: AppServices,
  viewer: Viewer,
  id: string,
  body: UpdateTrustPolicyRequest,
  ip: string,
): Promise<TrustPolicy> {
  const before = toPolicy(await ownedPolicy(db, viewer, id));
  const row = await db
    .updateTable('trust_policies')
    .set({
      ...(body.level === undefined ? {} : { level: body.level }),
      ...(body.toolOverrides === undefined ? {} : { tool_overrides: json(body.toolOverrides) }),
      ...(body.spendCap === undefined ? {} : { spend_cap: jsonOrNull(body.spendCap) }),
      ...(body.rateCap === undefined ? {} : { rate_cap: jsonOrNull(body.rateCap) }),
      ...(body.quietHours === undefined ? {} : { quiet_hours: jsonOrNull(body.quietHours) }),
      updated_at: services.now(),
    })
    .where('id', '=', id)
    .returningAll()
    .executeTakeFirstOrThrow();
  const policy = toPolicy(row);
  await audit(db, services, {
    orgId: viewer.orgId,
    action: AUDIT.policyUpdated,
    actor: actorOf(viewer),
    target: 'trustPolicy',
    targetId: id,
    targetLabel: policy.subject.name ?? policy.subject.id ?? policy.subject.kind,
    ip,
    details: { before: { level: before.level }, after: body },
  });
  return policy;
}

export async function deletePolicy(
  db: ApprovalsDb,
  services: AppServices,
  viewer: Viewer,
  id: string,
  ip: string,
): Promise<null> {
  const policy = toPolicy(await ownedPolicy(db, viewer, id));
  await db.deleteFrom('trust_policies').where('id', '=', id).execute();
  await audit(db, services, {
    orgId: viewer.orgId,
    action: AUDIT.policyDeleted,
    actor: actorOf(viewer),
    target: 'trustPolicy',
    targetId: id,
    targetLabel: policy.subject.name ?? policy.subject.id ?? policy.subject.kind,
    ip,
    details: { scope: policy.scope, subject: policy.subject, level: policy.level },
  });
  return null;
}

// ── Routing ────────────────────────────────────────────────────────────────────────────────────────────────────

async function routingOf(db: ApprovalsDb, orgId: string, userId: string): Promise<ApprovalRouting> {
  if (!isUuid(userId)) return toRouting(undefined);
  const row = await db
    .selectFrom('approval_routing')
    .selectAll()
    .where('org_id', '=', orgId)
    .where('user_id', '=', userId)
    .executeTakeFirst();
  return toRouting(row);
}

export const getRouting = (db: ApprovalsDb, viewer: Viewer): Promise<ApprovalRouting> =>
  routingOf(db, viewer.orgId, viewer.userId);

/**
 * Checks an assignee names an enabled member of the organisation `orgId`, or one of its fixed roles that someone there
 * holds (it stands for the members holding it: a role nobody holds could never answer); answers it with the stored
 * name (accounts phase 2b: `org_members`).
 */
async function checkAssignee(db: ApprovalsDb, orgId: string, assignee: ApprovalAssignee): Promise<ApprovalAssignee> {
  if (assignee.kind === 'role') {
    if (!isRole(assignee.id) || (await orgMemberIds(db, orgId, [assignee.id])).length === 0) {
      throw validation('The organisation has no such role.');
    }
    return { kind: 'role', id: assignee.id, name: ROLE_NAMES[assignee.id] };
  }
  const user = isUuid(assignee.id)
    ? await db
        .$extendTables<MemberTables>()
        .selectFrom('users')
        .innerJoin('org_members', 'org_members.user_id', 'users.id')
        .select('users.display_name')
        .where('users.id', '=', assignee.id)
        .where('org_members.org_id', '=', orgId)
        .where('users.disabled_at', 'is', null)
        .executeTakeFirst()
    : undefined;
  if (user === undefined) throw validation('The assignee is not a member of this organisation.');
  return { kind: 'user', id: assignee.id, name: user.display_name };
}

export async function updateRouting(
  db: ApprovalsDb,
  services: AppServices,
  viewer: Viewer,
  body: UpdateApprovalRoutingRequest,
  ip: string,
): Promise<ApprovalRouting> {
  const current = await getRouting(db, viewer);
  // Absent keeps the current value; null clears it.
  const escalateTo =
    body.escalateTo === undefined
      ? current.escalateTo
      : body.escalateTo === null
        ? null
        : await checkAssignee(db, viewer.orgId, body.escalateTo);
  const delegate =
    body.delegate === undefined
      ? current.delegate
      : body.delegate === null
        ? null
        : { to: await checkAssignee(db, viewer.orgId, body.delegate.to), until: body.delegate.until };
  const next: ApprovalRouting = {
    escalateAfterMinutes:
      body.escalateAfterMinutes === undefined ? current.escalateAfterMinutes : body.escalateAfterMinutes,
    escalateTo,
    delegate,
    defaultExpiryMinutes: body.defaultExpiryMinutes ?? current.defaultExpiryMinutes,
    lowRiskOneTap: body.lowRiskOneTap ?? current.lowRiskOneTap,
  };
  const values = {
    escalate_after_minutes: next.escalateAfterMinutes,
    escalate_to: jsonOrNull(next.escalateTo),
    delegate: jsonOrNull(next.delegate),
    default_expiry_minutes: next.defaultExpiryMinutes,
    low_risk_one_tap: next.lowRiskOneTap,
    updated_at: services.now(),
  };
  await db
    .insertInto('approval_routing')
    .values({ org_id: viewer.orgId, user_id: viewer.userId, ...values })
    .onConflict((oc) => oc.columns(['org_id', 'user_id']).doUpdateSet(values))
    .execute();
  await audit(db, services, {
    orgId: viewer.orgId,
    action: AUDIT.routingUpdated,
    actor: actorOf(viewer),
    target: 'approval',
    targetId: viewer.userId,
    targetLabel: viewer.principal.displayName,
    ip,
    details: { routing: next },
  });
  return next;
}

// ── Filing ─────────────────────────────────────────────────────────────────────────────────────────────────────

/** The grant ("always" approval) that covers this tool for this requester here, if one does. */
async function grantFor(
  db: ApprovalsDb,
  body: CreateApprovalRequest,
): Promise<{ readonly id: string; readonly scope: 'tool' | 'session' | 'conversation' } | undefined> {
  const runId = body.run?.id ?? null;
  const conversationId = body.conversationId ?? null;
  return db
    .selectFrom('approval_grants')
    .select(['id', 'scope'])
    .where('requester_id', '=', body.requester.id)
    .where('tool', '=', body.tool)
    .where((eb) =>
      eb.or([
        eb('scope', '=', 'tool'),
        ...(runId === null ? [] : [eb.and([eb('scope', '=', 'session'), eb('within', '=', runId)])]),
        ...(conversationId === null
          ? []
          : [eb.and([eb('scope', '=', 'conversation'), eb('within', '=', conversationId)])]),
      ]),
    )
    .orderBy('created_at')
    .executeTakeFirst();
}

function checkActions(body: CreateApprovalRequest): void {
  const actions = body.actions ?? DEFAULT_APPROVAL_ACTIONS;
  const ids = new Set(actions.map((action) => action.id));
  if (ids.size !== actions.length) throw validation('Action ids must be unique.');
  for (const action of actions) {
    if (action.confirm === 'typed' && (action.confirmPhrase ?? '') === '') {
      throw validation('A typed confirmation needs its confirmPhrase.');
    }
  }
}

/** Who decides: the asked assignee, else the requester's owner (a member), else whoever filed it. */
async function routeOf(
  db: ApprovalsDb,
  viewer: Viewer,
  body: CreateApprovalRequest,
): Promise<{ readonly assignee: ApprovalAssignee; readonly routing: ApprovalRouting; readonly delegated: boolean }> {
  let assignee: ApprovalAssignee;
  if (body.assignee !== undefined) {
    assignee = await checkAssignee(db, viewer.orgId, body.assignee);
  } else {
    const ownerId = body.requester.ownerId;
    const owner =
      ownerId === undefined || ownerId === viewer.userId
        ? undefined
        : await checkAssignee(db, viewer.orgId, { kind: 'user', id: ownerId, name: '' }).catch((error: unknown) => {
            if (error instanceof HttpError) return undefined;
            throw error;
          });
    assignee = owner ?? { kind: 'user', id: viewer.userId, name: viewer.principal.displayName };
  }
  const routing =
    assignee.kind === 'user' ? await routingOf(db, viewer.orgId, assignee.id) : await getRouting(db, viewer);
  return { assignee, routing, delegated: false };
}

/**
 * Tools only a person may answer, whatever the trust policies, the session's mode (Auto, Bypass) or a grant say: the
 * deploy desk's `request_deploy` (a deploy, this app's own update included, starts only on a person's accept), and
 * the databases module's row changes and deployment stops and restarts (../databases/cards.ts).
 */
export const PERSON_ONLY_TOOLS: ReadonlySet<string> = new Set([
  'request_deploy',
  'database_change',
  'deployment_control',
]);

/**
 * A verifier's seam (never set in production): `policyDecides` lets a policy answer a person-only tool;
 * `pressUnbound` lets a decision of one be made without the person's press key (the launch token alone).
 */
export const approvalSeams: { policyDecides: boolean; pressUnbound: boolean } = {
  policyDecides: false,
  pressUnbound: false,
};

/** How a decision reached this process: `personPress` when it carried the person's press key (core/auth/person-press.ts). */
export interface DecisionOrigin {
  readonly personPress: boolean;
}

/**
 * The person's own decisions on person-only cards, made in THIS process (never stored: the press key is this process's
 * too, so a restart forgets both). The desk takes one with `takePersonDecision` before it starts anything, and the
 * authenticator code the person typed on the card travels here, in memory only: it is stripped from the stored
 * decision, so no reader of the approval (a session's own Bash holds the launch token) ever sees it.
 */
const personDecisions = new Map<string, { readonly code: string | null }>();

/** The person's press on a person-only card, once: its typed code (or null), or undefined when no person pressed it. */
export function takePersonDecision(approvalId: string): { readonly code: string | null } | undefined {
  const found = personDecisions.get(approvalId);
  personDecisions.delete(approvalId);
  return found;
}

const CODE_FIELD = 'code';

/**
 * A card only the person decides: a person-only tool's card whose filer marked it so (`meta.personOnly`, the deploy
 * desk's card). A permission prompt for the same tool (may the agent ask?) is not one: answering it only lets the
 * agent file the card.
 */
function personOnlyCard(row: { readonly tool: string; readonly meta: unknown }): boolean {
  if (!PERSON_ONLY_TOOLS.has(row.tool)) return false;
  let meta: unknown = row.meta;
  if (typeof meta === 'string') {
    try {
      meta = JSON.parse(meta) as unknown;
    } catch {
      return true; // unreadable: treated as the person's (fail closed)
    }
  }
  return typeof meta === 'object' && meta !== null && (meta as Record<string, unknown>)['personOnly'] === true;
}

/** A person-only card's edited args without the typed code (kept in memory for the desk), and that code. */
function withoutCode(edited: ApprovalData): { readonly kept: ApprovalData; readonly code: string | null } {
  if (!(CODE_FIELD in edited)) return { kept: edited, code: null };
  const { [CODE_FIELD]: typed, ...rest } = edited;
  return { kept: { ...rest, [CODE_FIELD]: '' }, code: typeof typed === 'string' ? typed : null };
}

export async function createApproval(
  db: ApprovalsDb,
  services: AppServices,
  viewer: Viewer,
  body: CreateApprovalRequest,
  ip: string,
): Promise<ApprovalCreated> {
  if (body.expiryAction === 'approve' && !isLowRisk(body.risk)) {
    throw validation('Only a low-risk request may approve on expiry.');
  }
  checkActions(body);
  const now = services.now();
  const evaluated = await evaluateFor(db, services, {
    requester: body.requester,
    tool: body.tool,
    risk: body.risk,
    at: now,
    ...(body.spend === undefined ? {} : { spend: body.spend }),
  });
  // A person-only tool (a deploy) is never answered by a trust policy, a mode's level or an "always" grant.
  const personOnly = PERSON_ONLY_TOOLS.has(body.tool) && !approvalSeams.policyDecides;
  const verdict: TrustEvaluation = personOnly
    ? { ...evaluated, outcome: 'ask', level: 'ask_all', reason: 'ask_all' }
    : evaluated;
  const grant = personOnly ? undefined : await grantFor(db, body);
  const dryRun = body.mode === 'dry_run' || verdict.outcome === 'dry_run';
  const autoApprove = !dryRun && (verdict.outcome === 'execute' || grant !== undefined);
  const route = await routeOf(db, viewer, body);
  let assignee = route.assignee;
  const delegate = route.routing.delegate;
  if (delegate !== null && Date.parse(delegate.until) > now.getTime()) assignee = delegate.to;
  const argsHash = hashArgs(body.args);
  const decidedBy: ApprovalDecider | null = !autoApprove
    ? null
    : grant !== undefined
      ? { kind: 'grant', id: grant.id, name: null }
      : { kind: 'policy', id: verdict.policyId, name: null };
  const decision: ApprovalDecision | null =
    decidedBy === null
      ? null
      : {
          actionId:
            (body.actions ?? DEFAULT_APPROVAL_ACTIONS).find((action) => action.effect === 'approve')?.id ?? 'approve',
          effect: 'approve',
          scope: grant?.scope ?? 'once',
          editedArgs: null,
          comment: null,
          payload: null,
          decidedBy,
          decidedAt: now.toISOString(),
          approvedArgsHash: argsHash,
        };
  const pending = decision === null;
  const expiresAt = new Date(now.getTime() + (body.expiresInMinutes ?? route.routing.defaultExpiryMinutes) * MINUTE_MS);
  const escalate =
    pending && route.routing.escalateAfterMinutes !== null && route.routing.escalateTo !== null
      ? { at: new Date(now.getTime() + route.routing.escalateAfterMinutes * MINUTE_MS), to: route.routing.escalateTo }
      : null;
  const token = randomBytes(32).toString('base64url');
  const row = await db
    .insertInto('approval_requests')
    .values({
      id: randomUUID(),
      org_id: viewer.orgId,
      created_by: viewer.userId,
      // Local mode's session id names the machine, not a session: recording it would stop the person answering.
      created_session: viewer.principal.sessionId === LOCAL_SESSION_ID ? null : viewer.principal.sessionId,
      v: APPROVAL_CONTRACT_VERSION,
      tool: body.tool,
      title: body.title,
      reason: body.reason ?? null,
      args: json(body.args),
      args_hash: argsHash,
      preview: json(body.preview),
      risk: body.risk,
      source: body.source,
      requester: json(body.requester),
      requester_id: body.requester.id,
      owner_id: body.requester.ownerId ?? null,
      run: jsonOrNull(body.run ?? null),
      run_id: body.run?.id ?? null,
      conversation_id: body.conversationId ?? null,
      message_id: body.messageId ?? null,
      actions: json(body.actions ?? DEFAULT_APPROVAL_ACTIONS),
      fields: jsonOrNull(body.fields ?? null),
      meta: json(body.meta ?? {}),
      mode: dryRun ? 'dry_run' : 'live',
      status: pending ? 'pending' : 'approved',
      assignee: json(assignee),
      assignee_kind: assignee.kind,
      assignee_id: assignee.id,
      created_at: now,
      expires_at: expiresAt,
      expiry_action: body.expiryAction ?? 'reject',
      escalate_at: escalate?.at ?? null,
      escalate_to: jsonOrNull(escalate?.to ?? null),
      escalated_at: null,
      decision: jsonOrNull(decision),
      execution: null,
      policy: json({
        level: verdict.level,
        policyId: verdict.policyId,
        reason: grant !== undefined ? 'grant' : verdict.reason,
      }),
      token_hash: sha256(token),
      claimed_at: null,
    })
    .returningAll()
    .executeTakeFirstOrThrow();
  if (pending) {
    await scheduleSweep(db, EXPIRE_JOB, expiresAt);
    if (escalate !== null) await scheduleSweep(db, ESCALATE_JOB, escalate.at);
  }
  await audit(db, services, {
    orgId: viewer.orgId,
    action: AUDIT.requested,
    actor: actorOf(viewer),
    target: 'approval',
    targetId: row.id,
    targetLabel: row.title,
    ip,
    details: {
      tool: row.tool,
      risk: row.risk,
      mode: row.mode,
      status: row.status,
      requester: body.requester,
      argsHash,
      ...(decidedBy === null ? {} : { decidedBy }),
    },
  });
  if (pending) {
    await notifyAssignee(db, services, row, `${body.requester.name} asks for your approval`, viewer.userId);
  }
  await announce(db, services, row);
  return { approval: toApproval(row), executionToken: token };
}

// ── Deciding ───────────────────────────────────────────────────────────────────────────────────────────────────

export async function respondToApproval(
  db: ApprovalsDb,
  services: AppServices,
  viewer: Viewer,
  id: string,
  body: RespondToApprovalRequest,
  ip: string,
  origin: DecisionOrigin = { personPress: false },
): Promise<ApprovalRequest> {
  const row = await load(db, viewer, id, true);
  if (!mayDecide(row, viewer)) throw forbidden('Only the assignee can decide this request.');
  // A person-only card (a deploy) is decided only by the person's own press: the launch token alone is what a
  // session's own Bash could send (core/auth/person-press.ts), so it never decides one, either way.
  const personOnly = personOnlyCard(row);
  if (personOnly && !origin.personPress && !approvalSeams.pressUnbound)
    throw forbidden('Answer this card in the app’s window or on the signed-in page: this client cannot decide it.');
  const once = rulesOf(services).decideOnce;
  if (once && row.status !== 'pending') throw conflict('This request was already decided.');
  const now = services.now();
  if (row.expires_at !== null && row.expires_at.getTime() <= now.getTime()) throw conflict('This request expired.');
  // No self-approval: the session that filed it (an agent's) never decides it, nor does a person their own request.
  if (row.created_session !== null && row.created_session === viewer.principal.sessionId) {
    throw forbidden('The session that asked cannot decide.');
  }
  if (row.requester.kind === 'user' && row.requester.id === viewer.userId) {
    throw forbidden('A person cannot approve their own request.');
  }
  if (body.argsHash !== row.args_hash) throw conflict('The arguments changed since you looked: reload them.');
  const action = row.actions.find((candidate) => candidate.id === body.actionId);
  if (action === undefined) throw validation('The request offers no such action.');
  const scope = body.scope ?? 'once';
  if (scope !== 'once' && !(action.scopes ?? []).includes(scope)) throw validation('The action offers no such scope.');
  const comment = body.comment?.trim() ?? '';
  if (action.requireComment === true && comment === '') throw validation('This action needs a comment.');

  let approvedArgsHash: string | null = null;
  let editedArgs: ApprovalData | null = null;
  let code: string | null = null;
  if (action.effect === 'approve') {
    if (!REAUTH_FREE_RISKS.has(row.risk)) {
      requireRecentAuth(viewer.principal, now, services.config.AUTH_REAUTH_WINDOW);
    }
    if (body.editedArgs !== undefined) {
      const problems = validateApprovalEdits(row.fields, row.args, body.editedArgs);
      if (problems.length > 0) {
        throw validation(
          `The edited arguments do not match the form: ${problems.map((p) => `${p.field}: ${p.code}`).join('; ')}`,
        );
      }
      // A person-only card's typed code is never stored (see takePersonDecision): the args are kept with it blank.
      const typed = personOnly ? withoutCode(body.editedArgs) : { kept: body.editedArgs, code: null };
      code = typed.code;
      approvedArgsHash = hashArgs(typed.kept);
      editedArgs = approvedArgsHash === row.args_hash ? null : typed.kept;
    } else {
      approvedArgsHash = row.args_hash;
    }
    if (scope !== 'once') {
      const within = scope === 'session' ? row.run_id : scope === 'conversation' ? row.conversation_id : null;
      if (scope !== 'tool' && within === null) throw validation('This request has no run or conversation to cover.');
      await db
        .insertInto('approval_grants')
        .values({
          id: randomUUID(),
          org_id: row.org_id,
          granted_by: viewer.userId,
          requester_id: row.requester_id,
          tool: row.tool,
          scope,
          within,
          created_at: now,
        })
        .execute();
    }
  }
  const decision: ApprovalDecision = {
    actionId: action.id,
    effect: action.effect,
    scope,
    editedArgs,
    comment: comment === '' ? null : comment,
    payload: body.payload ?? null,
    decidedBy: { kind: 'user', id: viewer.userId, name: viewer.principal.displayName },
    decidedAt: now.toISOString(),
    approvedArgsHash,
  };
  const updated = await db
    .updateTable('approval_requests')
    .set({ status: action.effect === 'approve' ? 'approved' : 'rejected', decision: json(decision) })
    .where('id', '=', row.id)
    .$if(once, (q) => q.where('status', '=', 'pending'))
    .returningAll()
    .executeTakeFirst();
  if (updated === undefined) throw conflict('This request was already decided.');
  if (personOnly && (origin.personPress || approvalSeams.pressUnbound)) personDecisions.set(row.id, { code });
  await audit(db, services, {
    orgId: row.org_id,
    action: AUDIT.decided,
    actor: actorOf(viewer),
    target: 'approval',
    targetId: row.id,
    targetLabel: row.title,
    ip,
    details: {
      actionId: action.id,
      effect: action.effect,
      scope,
      edited: editedArgs !== null,
      comment: decision.comment,
      approvedArgsHash,
      ...(personOnly ? { personPress: origin.personPress } : {}),
    },
  });
  await announce(db, services, updated);
  return toApproval(updated);
}

export async function respondToApprovals(
  db: ApprovalsDb,
  services: AppServices,
  viewer: Viewer,
  body: RespondToApprovalsRequest,
  ip: string,
): Promise<ApprovalBatchResult> {
  const results: ApprovalBatchResult['results'][number][] = [];
  for (const item of body.items) {
    try {
      // Every refusal below is thrown before anything is written, so the transaction stays usable for the rest.
      const row = await load(db, viewer, item.id);
      // A person-only card (a deploy) is never answered in bulk: one card, one press.
      if (personOnlyCard(row)) throw forbidden('A deploy card is answered on its own, never in bulk.');
      if (body.effect === 'approve' && !isLowRisk(row.risk)) {
        throw validation('Only low-risk requests can be approved in bulk.');
      }
      const action = row.actions.find(
        (candidate) => candidate.effect === body.effect && candidate.confirm === undefined,
      );
      if (action === undefined) throw validation('The request offers no such action.');
      const approval = await respondToApproval(
        db,
        services,
        viewer,
        item.id,
        {
          actionId: action.id,
          argsHash: item.argsHash,
          ...(body.comment === undefined ? {} : { comment: body.comment }),
        },
        ip,
      );
      results.push({ id: item.id, approval, error: null });
    } catch (error) {
      if (!(error instanceof HttpError)) throw error;
      results.push({ id: item.id, approval: null, error: { code: error.code, message: error.message } });
    }
  }
  return { results };
}

export async function reassignApproval(
  db: ApprovalsDb,
  services: AppServices,
  viewer: Viewer,
  id: string,
  asked: ApprovalAssignee,
  ip: string,
): Promise<ApprovalRequest> {
  const row = await load(db, viewer, id, true);
  if (!mayDecide(row, viewer)) throw forbidden('Only the assignee can hand this request on.');
  if (row.status !== 'pending') throw conflict('This request was already decided.');
  const assignee = await checkAssignee(db, row.org_id, asked);
  const updated = await db
    .updateTable('approval_requests')
    .set({ assignee: json(assignee), assignee_kind: assignee.kind, assignee_id: assignee.id })
    .where('id', '=', row.id)
    .returningAll()
    .executeTakeFirstOrThrow();
  await audit(db, services, {
    orgId: row.org_id,
    action: AUDIT.reassigned,
    actor: actorOf(viewer),
    target: 'approval',
    targetId: row.id,
    targetLabel: row.title,
    ip,
    details: { from: row.assignee, to: assignee },
  });
  await notifyAssignee(db, services, updated, `${viewer.principal.displayName} handed you a request`, viewer.userId);
  await announce(db, services, updated);
  return toApproval(updated);
}

export async function cancelApproval(
  db: ApprovalsDb,
  services: AppServices,
  viewer: Viewer,
  id: string,
  ip: string,
): Promise<ApprovalRequest> {
  const row = await load(db, viewer, id, true);
  if (!viewer.admin && row.created_by !== viewer.userId && row.owner_id !== viewer.userId) {
    throw forbidden('Only the requester can cancel it.');
  }
  if (row.status !== 'pending') throw conflict('This request was already decided.');
  const updated = await db
    .updateTable('approval_requests')
    .set({ status: 'cancelled' })
    .where('id', '=', row.id)
    .returningAll()
    .executeTakeFirstOrThrow();
  await audit(db, services, {
    orgId: row.org_id,
    action: AUDIT.cancelled,
    actor: actorOf(viewer),
    target: 'approval',
    targetId: row.id,
    targetLabel: row.title,
    ip,
  });
  await announce(db, services, updated);
  return toApproval(updated);
}

// ── Executing ──────────────────────────────────────────────────────────────────────────────────────────────────

/** The token is the capability: anyone in the organisation holding it may execute, nobody without it. */
async function withToken(db: ApprovalsDb, id: string, token: string): Promise<ApprovalRow> {
  if (!isUuid(id)) throw notFound('The approval request');
  const row = await db.selectFrom('approval_requests').selectAll().where('id', '=', id).executeTakeFirst();
  if (row === undefined) throw notFound('The approval request');
  const given = Buffer.from(sha256(token), 'hex');
  const stored = Buffer.from(row.token_hash, 'hex');
  if (given.length !== stored.length || !timingSafeEqual(given, stored)) throw forbidden('Wrong execution token.');
  return row;
}

export async function claimExecution(
  db: ApprovalsDb,
  services: AppServices,
  viewer: Viewer,
  id: string,
  body: ClaimApprovalExecutionRequest,
  ip: string,
): Promise<ApprovalExecutionClaim> {
  const row = await withToken(db, id, body.executionToken);
  if (row.mode === 'dry_run') throw conflict('A dry run is never executed.');
  if (row.claimed_at !== null) throw conflict('This approval was already executed.');
  if (row.status !== 'approved' || row.decision === null) throw conflict('Only an approved request can execute.');
  if (row.decision.approvedArgsHash !== body.argsHash) {
    throw conflict('These are not the approved arguments: run exactly what was approved.');
  }
  const now = services.now();
  // Once: the guard on status and claimed_at makes a concurrent second claim update nothing.
  const updated = await db
    .updateTable('approval_requests')
    .set({
      status: 'running',
      claimed_at: now,
      execution: json({ status: 'running', startedAt: now.toISOString(), finishedAt: null, result: null, error: null }),
    })
    .where('id', '=', row.id)
    .where('status', '=', 'approved')
    .where('claimed_at', 'is', null)
    .returningAll()
    .executeTakeFirst();
  if (updated === undefined) throw conflict('This approval was already executed.');
  await audit(db, services, {
    orgId: row.org_id,
    action: AUDIT.executed,
    actor: actorOf(viewer),
    target: 'approval',
    targetId: row.id,
    targetLabel: row.title,
    ip,
    details: { argsHash: body.argsHash },
  });
  await announce(db, services, updated);
  return { approval: toApproval(updated), args: row.decision.editedArgs ?? row.args };
}

export async function completeExecution(
  db: ApprovalsDb,
  services: AppServices,
  viewer: Viewer,
  id: string,
  body: CompleteApprovalExecutionRequest,
  ip: string,
): Promise<ApprovalRequest> {
  const row = await withToken(db, id, body.executionToken);
  if (row.status !== 'running' || row.execution === null) throw conflict('This request is not running.');
  const execution = {
    status: body.status,
    startedAt: row.execution.startedAt,
    finishedAt: services.now().toISOString(),
    result: body.result ?? null,
    error: body.error ?? null,
  };
  const updated = await db
    .updateTable('approval_requests')
    .set({ status: body.status, execution: json(execution) })
    .where('id', '=', row.id)
    .where('status', '=', 'running')
    .returningAll()
    .executeTakeFirstOrThrow();
  await audit(db, services, {
    orgId: row.org_id,
    action: AUDIT.completed,
    actor: actorOf(viewer),
    target: 'approval',
    targetId: row.id,
    targetLabel: row.title,
    ip,
    details: { status: body.status, ...(body.error === undefined ? {} : { error: body.error }) },
  });
  await announce(db, services, updated);
  return toApproval(updated);
}

// ── Jobs (system scope: they span every organisation) ──────────────────────────────────────────────────────────

/** `approvals.expire`: pending requests past `expiresAt` are rejected (approved only if asked and low risk). */
export async function expireDue(services: AppServices): Promise<number> {
  const now = services.now();
  const due = await approvalsDb(services.db)
    .selectFrom('approval_requests')
    .select('id')
    .where('status', '=', 'pending')
    .where('expires_at', '<=', now)
    .orderBy('expires_at')
    .limit(SWEEP_BATCH)
    .execute();
  for (const { id } of due) {
    await services.db.transaction().execute(async (trx) => {
      const db = approvalsDb(trx);
      const row = await db
        .selectFrom('approval_requests')
        .selectAll()
        .where('id', '=', id)
        .where('status', '=', 'pending')
        .executeTakeFirst();
      if (row === undefined) return; // decided meanwhile: nothing to do (idempotent)
      const approve = row.expiry_action === 'approve' && isLowRisk(row.risk);
      const decision: ApprovalDecision = {
        actionId: row.actions.find((action) => action.effect === (approve ? 'approve' : 'reject'))?.id ?? 'reject',
        effect: approve ? 'approve' : 'reject',
        scope: 'once',
        editedArgs: null,
        comment: null,
        payload: null,
        decidedBy: { kind: 'expiry', id: null, name: null },
        decidedAt: now.toISOString(),
        approvedArgsHash: approve ? row.args_hash : null,
      };
      const updated = await db
        .updateTable('approval_requests')
        .set({ status: approve ? 'approved' : 'expired', decision: json(decision) })
        .where('id', '=', id)
        .returningAll()
        .executeTakeFirstOrThrow();
      await audit(db, services, {
        orgId: row.org_id,
        action: AUDIT.expired,
        actor: SYSTEM_ACTOR,
        target: 'approval',
        targetId: row.id,
        targetLabel: row.title,
        details: { effect: decision.effect },
      });
      await announce(db, services, updated);
    });
  }
  await rescheduleExpiry(services, due.length === SWEEP_BATCH);
  return due.length;
}

async function rescheduleExpiry(services: AppServices, more: boolean): Promise<void> {
  const db = approvalsDb(services.db);
  if (more) {
    await scheduleSweep(db, EXPIRE_JOB, services.now());
    return;
  }
  const next = await db
    .selectFrom('approval_requests')
    .select((eb) => eb.fn.min('expires_at').as('due'))
    .where('status', '=', 'pending')
    .executeTakeFirst();
  const due = (next?.due ?? null) as Date | string | null;
  if (due !== null) await scheduleSweep(db, EXPIRE_JOB, new Date(due));
}

/** `approvals.escalate`: pending requests past their escalation time go to the routing's `escalateTo`. */
export async function escalateDue(services: AppServices): Promise<number> {
  const now = services.now();
  const due = await approvalsDb(services.db)
    .selectFrom('approval_requests')
    .select('id')
    .where('status', '=', 'pending')
    .where('escalated_at', 'is', null)
    .where('escalate_at', '<=', now)
    .orderBy('escalate_at')
    .limit(SWEEP_BATCH)
    .execute();
  for (const { id } of due) {
    await services.db.transaction().execute(async (trx) => {
      const db = approvalsDb(trx);
      const row = await db
        .selectFrom('approval_requests')
        .selectAll()
        .where('id', '=', id)
        .where('status', '=', 'pending')
        .where('escalated_at', 'is', null)
        .executeTakeFirst();
      if (row?.escalate_to == null) return; // decided or escalated meanwhile (idempotent)
      const to = row.escalate_to;
      const updated = await db
        .updateTable('approval_requests')
        .set({ assignee: json(to), assignee_kind: to.kind, assignee_id: to.id, escalated_at: now })
        .where('id', '=', id)
        .returningAll()
        .executeTakeFirstOrThrow();
      await audit(db, services, {
        orgId: row.org_id,
        action: AUDIT.escalated,
        actor: SYSTEM_ACTOR,
        target: 'approval',
        targetId: row.id,
        targetLabel: row.title,
        details: { from: row.assignee, to },
      });
      await notifyAssignee(db, services, updated, `Escalated to you: ${row.requester.name} asks for approval`, null);
      await announce(db, services, updated);
    });
  }
  if (due.length === SWEEP_BATCH) await scheduleSweep(services.db, ESCALATE_JOB, services.now());
  return due.length;
}
