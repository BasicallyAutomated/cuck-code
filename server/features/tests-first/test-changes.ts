/**
 * The person's cards for `propose_test_change` (round two, lane TESTS; A5.45; packages/agent-runtime/src/tools/tests/
 * propose-change.ts): the agent's request to change EXISTING tests, acceptance items or the spec, filed as an approval
 * card (../approvals: the Approvals page and the card in the turn). Test protection (server/features/quality/lanes/
 * tests.ts) lets an edit of a file through only when a card naming it, for THIS session's line, was approved by a
 * PERSON: never by a trust policy or an "always" grant (risk `high`: no built-in policy runs it unasked). The paths
 * approved are the arguments as the person left them (an edit that narrows them narrows what opens).
 *
 * A session's line (backlog approval-card-pending-stall): the session, the sessions above it (its lead, the lead's
 * lead) and every worker under it. A card filed by any of them counts for all of them, so a worker is not asked again
 * for what its lead was granted, and the lead sees (and can wait on) its worker's card. Never a sibling's or another
 * tree's card: the line is read from `agent_sessions.parent_id` as the person, so it stays inside their sessions.
 */
import { comparablePath } from '@cuckcode/agent-runtime';
import type { TestChangeAccess, TestChangeListing, TestChangeProposal } from '@cuckcode/agent-runtime/tools';
import type { ApprovalRequest } from '../../../src/api/contract/index.ts';
import type { Principal } from '../../core/auth/principal.ts';
import { withTenant } from '../../core/db/tenancy.ts';
import type { AppServices } from '../../core/module.ts';
import { approvalsDb } from '../approvals/repo.ts';
import { createApproval, listApprovals, viewerOf } from '../approvals/service.ts';
import { sessionLineOf } from './session-line.ts';

export const TEST_CHANGE_TOOL = 'propose_test_change';
const IP = '127.0.0.1';
/** How many cards of each session of the line are read, and how many the line's list keeps (newest first). */
const READ_LIMIT = 100;

const stringsOf = (value: unknown): readonly string[] =>
  Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === 'string') : [];

/** Whether a PERSON approved the card (a policy, a grant or the clock never opens a test). */
export const personApproved = (approval: ApprovalRequest): boolean =>
  (approval.status === 'approved' || approval.status === 'running' || approval.status === 'done') &&
  approval.decision?.effect === 'approve' &&
  approval.decision.decidedBy.kind === 'user';

/** The files a card opens once approved: as the person left the arguments, compared as test protection compares. */
export const approvedPathsOf = (approval: ApprovalRequest): readonly string[] =>
  stringsOf((approval.decision?.editedArgs ?? approval.args)['paths'])
    .map(comparablePath)
    .filter((path) => path !== '');

function listingOf(approval: ApprovalRequest): TestChangeListing {
  const paths = stringsOf(approval.args['paths']);
  if (personApproved(approval))
    return { id: approval.id, status: 'approved', paths: approvedPathsOf(approval), next: 'edit those files now' };
  if (approval.status === 'pending')
    return {
      id: approval.id,
      status: 'pending',
      paths,
      next: 'wait for the person; keep the tests as they are meanwhile',
    };
  if (approval.status === 'expired')
    return { id: approval.id, status: 'expired', paths, next: 'ask again if the change is still needed' };
  const why = approval.decision?.comment ?? null;
  return {
    id: approval.id,
    status: 'declined',
    paths,
    next: `keep the tests: change the code, or stop and report the contradiction${why === null ? '' : ` (the person said: ${why})`}`,
  };
}

/** A card still waiting for the person, and the files it names (as test protection compares them). */
export interface PendingTestChange {
  readonly id: string;
  readonly paths: readonly string[];
}

export interface TestChangeCards extends TestChangeAccess {
  /** Every path a person approved a test change for in `sessionId`'s line (itself, above it, under it). */
  approvedPaths(sessionId: string): Promise<ReadonlySet<string>>;
  /** The cards of `sessionId`'s line still waiting for the person. */
  pendingCards(sessionId: string): Promise<readonly PendingTestChange[]>;
}

export function testChangeCards(services: AppServices, principal: Principal): TestChangeCards {
  const viewer = viewerOf(principal);
  const tenant = { userId: principal.userId, orgId: viewer.orgId };
  /** The cards of every session of `sessionId`'s line, newest first. */
  const cardsOf = (sessionId: string) =>
    withTenant(services.db, tenant, async (db) => {
      const line = await sessionLineOf(db, sessionId);
      const pages = await Promise.all(
        line.map((requester) =>
          listApprovals(approvalsDb(db), viewer, { limit: READ_LIMIT, tool: TEST_CHANGE_TOOL, requester }),
        ),
      );
      return pages
        .flatMap((page) => page.data)
        .sort((a, b) =>
          a.createdAt === b.createdAt ? b.id.localeCompare(a.id) : b.createdAt.localeCompare(a.createdAt),
        )
        .slice(0, READ_LIMIT);
    });
  return {
    async propose(session, proposal: TestChangeProposal) {
      const created = await withTenant(services.db, tenant, (db) =>
        createApproval(
          approvalsDb(db),
          services,
          viewer,
          {
            tool: TEST_CHANGE_TOOL,
            title: `Change tests: ${proposal.paths.join(', ')}`.slice(0, 200),
            reason: proposal.reason.slice(0, 500),
            args: { sessionId: session.id, paths: proposal.paths, reason: proposal.reason, change: proposal.change },
            preview: {
              kind: 'key_value',
              data: { files: proposal.paths.join('\n'), why: proposal.reason, change: proposal.change },
            },
            risk: 'high',
            source: 'agent',
            requester: { kind: 'agent', id: session.id, name: session.title, ownerId: principal.userId },
            conversationId: session.id,
            actions: [
              { id: 'approve', effect: 'approve', label: 'Allow the change' },
              { id: 'reject', effect: 'reject', label: 'Keep the tests' },
            ],
            assignee: { kind: 'user', id: principal.userId, name: principal.displayName },
            meta: { sessionId: session.id, testChange: true },
          },
          IP,
        ),
      ).catch((error: unknown) => (error instanceof Error ? error : new Error('the card could not be filed')));
      if (created instanceof Error) return { ok: false, reason: created.message };
      return { ok: true, card: listingOf(created.approval) };
    },
    async list(session) {
      return (await cardsOf(session.id)).map(listingOf);
    },
    async approvedPaths(sessionId) {
      const cards = await cardsOf(sessionId);
      return new Set(cards.filter(personApproved).flatMap(approvedPathsOf));
    },
    async pendingCards(sessionId) {
      return (await cardsOf(sessionId))
        .filter((card) => card.status === 'pending')
        .map((card) => ({
          id: card.id,
          paths: stringsOf(card.args['paths'])
            .map(comparablePath)
            .filter((path) => path !== ''),
        }));
    },
  };
}

/**
 * The tools' access (../tools/index.ts): the cards, refusing a proposal while the project's `testProtect` switch is
 * off (nothing is read-only then: the test can simply be edited).
 */
export function testChangeAccess(
  services: AppServices,
  principal: Principal,
  on: (projectId: string) => Promise<boolean>,
  testGlobs?: (sessionId: string) => Promise<readonly string[]>,
): TestChangeAccess {
  const cards = testChangeCards(services, principal);
  return {
    ...(testGlobs === undefined ? {} : { testGlobs: (session) => testGlobs(session.id) }),
    async propose(session, proposal, signal) {
      if (!(await on(session.projectId)))
        return {
          ok: false,
          reason: 'test protection is off for this project: edit the test directly, no card is needed',
        };
      return cards.propose(session, proposal, signal);
    },
    list: (session, signal) => cards.list(session, signal),
  };
}
