/**
 * Admin › Governance › AI policy: the form's draft and the request it saves (A4b.1). The builders live beside the
 * policy in the contract (src/api/contract/data-trail.ts), so the server proof sends the very body this form does;
 * this module is the form's one door to them (and the unit test's mutant seam).
 */
export {
  AI_POLICY_TIERS as TIERS,
  aiPolicyDraftOf as draftOf,
  aiPolicyDraftProblem as draftProblem,
  aiPolicyModelAllowed as modelAllowed,
  aiPolicyRequest as policyRequest,
  sameAiPolicy as samePolicy,
  type AiPolicyDraft as PolicyDraft,
} from '../../api/contract/index.ts';
