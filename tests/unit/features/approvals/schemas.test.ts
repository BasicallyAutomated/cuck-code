/** Approvals: each HTTP schema infers exactly its contract interface (compile-time equality). */
import { describe, expectTypeOf, it } from 'vitest';
import type * as z from 'zod';
import type {
  ApprovalBatchResult,
  ApprovalCounts,
  ApprovalCreated,
  ApprovalExecutionClaim,
  ApprovalRequest,
  ApprovalRouting,
  CompleteApprovalExecutionRequest,
  CreateApprovalRequest,
  CreateTrustPolicyRequest,
  EvaluateTrustPolicyRequest,
  RespondToApprovalRequest,
  RespondToApprovalsRequest,
  TrustEvaluation,
  TrustPolicy,
  TrustPolicyList,
  UpdateApprovalRoutingRequest,
  UpdateTrustPolicyRequest,
} from '../../../../src/api/contract/index.ts';
import {
  approvalBatchResultSchema,
  approvalCountsSchema,
  approvalCreatedSchema,
  approvalExecutionClaimSchema,
  approvalRequestSchema,
  approvalRoutingSchema,
  completeApprovalExecutionRequestSchema,
  createApprovalRequestSchema,
  createTrustPolicyRequestSchema,
  evaluateTrustPolicyRequestSchema,
  respondToApprovalRequestSchema,
  respondToApprovalsRequestSchema,
  trustEvaluationSchema,
  trustPolicyListSchema,
  trustPolicySchema,
  updateApprovalRoutingRequestSchema,
  updateTrustPolicyRequestSchema,
} from '../../../../src/api/worker/http/approvals.ts';

describe('approvals schemas ⇄ contract interfaces', () => {
  it('each schema infers exactly its interface', () => {
    expectTypeOf<z.infer<typeof approvalRequestSchema>>().toEqualTypeOf<ApprovalRequest>();
    expectTypeOf<z.infer<typeof approvalCountsSchema>>().toEqualTypeOf<ApprovalCounts>();
    expectTypeOf<z.infer<typeof approvalCreatedSchema>>().toEqualTypeOf<ApprovalCreated>();
    expectTypeOf<z.infer<typeof approvalBatchResultSchema>>().toEqualTypeOf<ApprovalBatchResult>();
    expectTypeOf<z.infer<typeof approvalExecutionClaimSchema>>().toEqualTypeOf<ApprovalExecutionClaim>();
    expectTypeOf<z.infer<typeof trustPolicySchema>>().toEqualTypeOf<TrustPolicy>();
    expectTypeOf<z.infer<typeof trustPolicyListSchema>>().toEqualTypeOf<TrustPolicyList>();
    expectTypeOf<z.infer<typeof trustEvaluationSchema>>().toEqualTypeOf<TrustEvaluation>();
    expectTypeOf<z.infer<typeof approvalRoutingSchema>>().toEqualTypeOf<ApprovalRouting>();
    // @gen:schema-types
  });

  it('each request schema parses into exactly its request type', () => {
    expectTypeOf<z.infer<typeof createApprovalRequestSchema>>().toEqualTypeOf<CreateApprovalRequest>();
    expectTypeOf<z.infer<typeof respondToApprovalRequestSchema>>().toEqualTypeOf<RespondToApprovalRequest>();
    expectTypeOf<z.infer<typeof respondToApprovalsRequestSchema>>().toEqualTypeOf<RespondToApprovalsRequest>();
    expectTypeOf<
      z.infer<typeof completeApprovalExecutionRequestSchema>
    >().toEqualTypeOf<CompleteApprovalExecutionRequest>();
    expectTypeOf<z.infer<typeof createTrustPolicyRequestSchema>>().toEqualTypeOf<CreateTrustPolicyRequest>();
    expectTypeOf<z.infer<typeof updateTrustPolicyRequestSchema>>().toEqualTypeOf<UpdateTrustPolicyRequest>();
    expectTypeOf<z.infer<typeof evaluateTrustPolicyRequestSchema>>().toEqualTypeOf<EvaluateTrustPolicyRequest>();
    expectTypeOf<z.infer<typeof updateApprovalRoutingRequestSchema>>().toEqualTypeOf<UpdateApprovalRoutingRequest>();
  });
});
