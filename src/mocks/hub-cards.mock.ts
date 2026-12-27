/**
 * Hub cards' mock data (hub API 2.3, src/api/contract/hub-cards.ts): a proposal parked in AutoHUB and a staged Front
 * Pages publish, each waiting for the person's press, with the answers the mock gives each press.
 */
import type { HubApprovalPart, HubCard, HubPublishPart } from '../api/contract/index.ts';
import { apiError } from './errors.ts';
import type { MockMutationVariants, MockVariants } from './types.ts';

export const SAMPLE_HUB_APPROVAL: HubApprovalPart = {
  type: 'hub_approval',
  id: 'hub-approval-appr_1',
  sessionId: 'mock-session',
  approvalId: 'appr_1',
  hubName: 'hub.example.com',
  organization: { id: 'biz_1', name: 'Example Org' },
  tool: 'propose_task_changes',
  area: 'tasks',
  title: 'Change 2 tasks',
  previewText: 'tasks:\n  - Paint the fence: status → done\n  - Order mulch: due → 2026-11-30',
  previewHash: 'a'.repeat(64),
  approveUrl: 'https://hub.example.com/mcp/approve/appr_1',
  status: 'waiting',
  ok: null,
  resultText: null,
  decidedVia: null,
  createdAt: '2026-11-23T12:00:00.000Z',
  expiresAt: '2026-11-24T12:00:00.000Z',
  decidedAt: null,
};

export const SAMPLE_HUB_PUBLISH: HubPublishPart = {
  type: 'hub_publish',
  id: 'hub-publish-pub_1',
  sessionId: 'mock-session',
  publishId: 'pub_1',
  projectId: 'mock-project',
  hubName: 'hub.example.com',
  organization: { id: 'biz_1', name: 'Example Org' },
  title: 'Garden planner demo',
  files: 14,
  unpackedBytes: 412_000,
  zipBytes: 120_000,
  zipSha256: 'abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG',
  replaces: null,
  status: 'staged',
  url: null,
  version: null,
  reason: null,
  decidedVia: null,
  createdAt: '2026-11-23T12:00:00.000Z',
  expiresAt: '2026-11-24T12:00:00.000Z',
  decidedAt: null,
};

export function createHubCardMocks() {
  return {
    getHubCard: {
      populated: SAMPLE_HUB_APPROVAL,
      empty: SAMPLE_HUB_PUBLISH,
      error: apiError('not_found', 'The card could not be found.', 'mock-req-hub-card', false),
      loading: { delayMs: 1_200 },
    } satisfies MockVariants<HubCard>,
    decideHubApproval: {
      success: {
        ...SAMPLE_HUB_APPROVAL,
        status: 'approved',
        ok: true,
        resultText: 'Changed 2 tasks.',
        decidedVia: 'app',
        decidedAt: '2026-11-23T12:05:00.000Z',
      },
      error: apiError('conflict', 'The proposal was already decided at the hub.', 'mock-req-hub-decide', false),
    } satisfies MockMutationVariants<HubApprovalPart>,
    decideHubPublish: {
      success: {
        ...SAMPLE_HUB_PUBLISH,
        status: 'published',
        url: 'https://hub.example.com/api/plugins/cuck/p/mock-build',
        version: 1,
        decidedVia: 'app',
        decidedAt: '2026-11-23T12:05:00.000Z',
      },
      error: apiError(
        'conflict',
        'The organization’s storage limit has no room for this build.',
        'mock-req-hub-publish',
        false,
      ),
    } satisfies MockMutationVariants<HubPublishPart>,
  };
}
