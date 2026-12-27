/**
 * The approvals module: requests an agent, model, automation or plugin files before it acts, deciding them, executing
 * an approved one exactly once, and the trust policies and routing behind them (src/api/contract/approvals.ts;
 * docs/api-contract.md › Approvals). Two jobs keep pending requests moving: `approvals.expire` (past `expiresAt`:
 * rejected, or approved when asked and low risk) and `approvals.escalate` (past the routing's escalation time: handed
 * to `escalateTo`).
 *
 *   create (trust evaluation → pending | approved | dry run; answers the execute-once token) → decide (the hash the
 *   person saw) → claim (token + the approved args hash; once) → complete (done | failed)
 *
 * Both modes: in local mode (SQLite) the one person answers every card (./service.ts).
 *
 * Removing it: delete this folder, its probes (scripts/check-backend/probes/approvals.ts) and their lines in
 * server/features/index.ts (both lists) and the probes index.
 */
import {
  approvalBatchResultSchema,
  approvalCountsSchema,
  approvalCreatedSchema,
  approvalExecutionClaimSchema,
  approvalPageSchema,
  approvalRequestSchema,
  approvalRoutingSchema,
  claimApprovalExecutionRequestSchema,
  completeApprovalExecutionRequestSchema,
  createApprovalRequestSchema,
  createTrustPolicyRequestSchema,
  evaluateTrustPolicyRequestSchema,
  listApprovalsQuerySchema,
  reassignApprovalRequestSchema,
  respondToApprovalRequestSchema,
  respondToApprovalsRequestSchema,
  trustEvaluationSchema,
  trustPolicyListSchema,
  trustPolicySchema,
  updateApprovalRoutingRequestSchema,
  updateTrustPolicyRequestSchema,
} from '../../../src/api/worker/http/approvals.ts';
import { handBackPartSchema, runHandBackRequestSchema } from '../../../src/api/worker/http/hand-backs.ts';
import { carriesPersonPress } from '../../core/auth/person-press.ts';
import { signedIn } from '../../core/http/routes.ts';
import { defineModule } from '../../core/module.ts';
import { getHandBack, handBackRulesOf, runHandBack } from './hand-backs.ts';
import { approvalsDb } from './repo.ts';
import {
  cancelApproval,
  claimExecution,
  completeExecution,
  countApprovals,
  createApproval,
  createPolicy,
  deletePolicy,
  escalateDue,
  ESCALATE_JOB,
  evaluatePolicy,
  expireDue,
  EXPIRE_JOB,
  getApproval,
  getRouting,
  listApprovals,
  listPolicies,
  reassignApproval,
  respondToApproval,
  respondToApprovals,
  updatePolicy,
  updateRouting,
  viewerOf,
} from './service.ts';
import { projectRowsCleanup } from '../code/project-rows.ts';

/** Its rows of a project, let go of when the project is deleted and swept at boot for orphans (../code/project-rows.ts). */
const PROJECT_ROWS = projectRowsCleanup('approvals', [['hand_backs', 'project_id']]);

export const approvalsModule = defineModule({
  id: 'approvals',
  hooks: { releaseProject: PROJECT_ROWS.release },
  afterMigrate: PROJECT_ROWS.sweep,
  migrations: new URL('./migrations/', import.meta.url),
  routes(routes, services) {
    routes.add(
      'listApprovals',
      { query: listApprovalsQuerySchema, response: approvalPageSchema },
      async ({ query, ctx }) => listApprovals(approvalsDb(ctx.db), viewerOf(signedIn(ctx)), query),
    );
    routes.add('getApprovalCounts', { response: approvalCountsSchema }, async ({ ctx }) =>
      countApprovals(approvalsDb(ctx.db), viewerOf(signedIn(ctx))),
    );
    // Not idempotent: the answer carries the execute-once token, which is never stored to replay.
    routes.add(
      'createApproval',
      { body: createApprovalRequestSchema, response: approvalCreatedSchema, idempotent: false },
      async ({ body, ctx }) =>
        createApproval(approvalsDb(ctx.db), services, viewerOf(signedIn(ctx)), body, ctx.request.ip),
    );
    routes.add('getApproval', { response: approvalRequestSchema }, async ({ path, ctx }) =>
      getApproval(approvalsDb(ctx.db), viewerOf(signedIn(ctx)), path.approvalId),
    );
    routes.add(
      'respondToApproval',
      { body: respondToApprovalRequestSchema, response: approvalRequestSchema },
      async ({ path, body, ctx }) =>
        respondToApproval(
          approvalsDb(ctx.db),
          services,
          viewerOf(signedIn(ctx)),
          path.approvalId,
          body,
          ctx.request.ip,
          // Whether the person pressed it (their press key): a person-only card (a deploy) needs it (./service.ts).
          { personPress: carriesPersonPress(ctx.request.headers) },
        ),
    );
    routes.add(
      'respondToApprovals',
      { body: respondToApprovalsRequestSchema, response: approvalBatchResultSchema },
      async ({ body, ctx }) =>
        respondToApprovals(approvalsDb(ctx.db), services, viewerOf(signedIn(ctx)), body, ctx.request.ip),
    );
    routes.add(
      'reassignApproval',
      { body: reassignApprovalRequestSchema, response: approvalRequestSchema },
      async ({ path, body, ctx }) =>
        reassignApproval(
          approvalsDb(ctx.db),
          services,
          viewerOf(signedIn(ctx)),
          path.approvalId,
          body.assignee,
          ctx.request.ip,
        ),
    );
    routes.add('cancelApproval', { response: approvalRequestSchema }, async ({ path, ctx }) =>
      cancelApproval(approvalsDb(ctx.db), services, viewerOf(signedIn(ctx)), path.approvalId, ctx.request.ip),
    );
    routes.add(
      'claimApprovalExecution',
      { body: claimApprovalExecutionRequestSchema, response: approvalExecutionClaimSchema, idempotent: false },
      async ({ path, body, ctx }) =>
        claimExecution(approvalsDb(ctx.db), services, viewerOf(signedIn(ctx)), path.approvalId, body, ctx.request.ip),
    );
    routes.add(
      'completeApprovalExecution',
      { body: completeApprovalExecutionRequestSchema, response: approvalRequestSchema },
      async ({ path, body, ctx }) =>
        completeExecution(
          approvalsDb(ctx.db),
          services,
          viewerOf(signedIn(ctx)),
          path.approvalId,
          body,
          ctx.request.ip,
        ),
    );
    routes.add('listTrustPolicies', { response: trustPolicyListSchema }, async ({ ctx }) =>
      listPolicies(approvalsDb(ctx.db), viewerOf(signedIn(ctx))),
    );
    routes.add(
      'createTrustPolicy',
      { body: createTrustPolicyRequestSchema, response: trustPolicySchema },
      async ({ body, ctx }) =>
        createPolicy(approvalsDb(ctx.db), services, viewerOf(signedIn(ctx)), body, ctx.request.ip),
    );
    routes.add(
      'updateTrustPolicy',
      { body: updateTrustPolicyRequestSchema, response: trustPolicySchema },
      async ({ path, body, ctx }) =>
        updatePolicy(approvalsDb(ctx.db), services, viewerOf(signedIn(ctx)), path.policyId, body, ctx.request.ip),
    );
    routes.add('deleteTrustPolicy', { response: null }, async ({ path, ctx }) =>
      deletePolicy(approvalsDb(ctx.db), services, viewerOf(signedIn(ctx)), path.policyId, ctx.request.ip),
    );
    routes.add(
      'evaluateTrustPolicy',
      { body: evaluateTrustPolicyRequestSchema, response: trustEvaluationSchema },
      async ({ body, ctx }) => {
        viewerOf(signedIn(ctx));
        return evaluatePolicy(approvalsDb(ctx.db), services, body);
      },
    );
    routes.add('getApprovalRouting', { response: approvalRoutingSchema }, async ({ ctx }) =>
      getRouting(approvalsDb(ctx.db), viewerOf(signedIn(ctx))),
    );
    routes.add('getHandBack', { response: handBackPartSchema }, async ({ path, ctx }) => {
      viewerOf(signedIn(ctx));
      return getHandBack(ctx.db, path.handBackId);
    });
    routes.add(
      'runHandBack',
      { body: runHandBackRequestSchema, response: handBackPartSchema, idempotent: false },
      async ({ path, body, ctx }) => {
        const viewer = viewerOf(signedIn(ctx));
        return runHandBack(
          ctx.db,
          services,
          { userId: viewer.userId, orgId: viewer.orgId, displayName: viewer.principal.displayName },
          path.handBackId,
          body,
          ctx.request.ip,
          // A Run goes on if the page goes away: it was approved, and its result lands on the card either way.
          new AbortController().signal,
          handBackRulesOf(services),
        );
      },
    );
    routes.add(
      'updateApprovalRouting',
      { body: updateApprovalRoutingRequestSchema, response: approvalRoutingSchema },
      async ({ body, ctx }) =>
        updateRouting(approvalsDb(ctx.db), services, viewerOf(signedIn(ctx)), body, ctx.request.ip),
    );
  },
  jobs: (services) => ({
    [EXPIRE_JOB]: async () => {
      await expireDue(services);
    },
    [ESCALATE_JOB]: async () => {
      await escalateDue(services);
    },
  }),
});
