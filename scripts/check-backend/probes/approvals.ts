/**
 * Probes for approvals (src/api/contract/approvals.ts): with `--writes`, a medium-risk request is filed (pending under
 * the default "ask when risky") and cancelled again, a personal trust policy is created and deleted, the routing is
 * patched with no change, and a "what would happen" evaluation is asked for.
 */
import { idOf, type Probes } from './types.ts';

const REQUESTER = { kind: 'agent', id: 'conformance-kit-agent', name: 'Conformance kit' } as const;

export const approvalsProbes: Probes = {
  createApproval: {
    write: {
      body: () => ({
        tool: 'conformance.noop',
        title: 'Conformance kit: a request it cancels',
        args: { note: 'nothing happens' },
        preview: { kind: 'key_value', data: { note: 'nothing happens' } },
        risk: 'medium',
        source: 'agent',
        requester: REQUESTER,
      }),
      // The answer is { approval, executionToken }.
      cleanup: {
        endpoint: 'cancelApproval',
        path: (result) => ({ approvalId: idOf((result as { readonly approval?: unknown }).approval) }),
      },
    },
  },
  createTrustPolicy: {
    write: {
      body: () => ({
        scope: 'user',
        subject: { kind: 'agent', id: REQUESTER.id, name: REQUESTER.name },
        level: 'ask_all',
      }),
      cleanup: { endpoint: 'deleteTrustPolicy', path: (result) => ({ policyId: idOf(result) }) },
    },
  },
  updateApprovalRouting: { write: { body: () => ({}) } },
  evaluateTrustPolicy: { write: { body: () => ({ requester: REQUESTER, tool: 'conformance.noop', risk: 'low' }) } },
};
