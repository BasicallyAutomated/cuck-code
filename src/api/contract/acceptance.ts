/**
 * A project's acceptance list over the API (round two, HORIZON, A5.46; docs/architecture/long-horizon.md): the list in
 * `.cuck/acceptance.json` (what must be true when the work is done, each item with how it is checked), what the server
 * ran to check it, and the agent's proposed changes waiting for a person. The server is server/features/acceptance.
 *
 *  - `getCodeAcceptance`: every item with its state, its verify, its last run and the evidence in the file; the frozen
 *    spec (`.cuck/spec.md`); the proposals. Whoever can see the project reads it.
 *  - `acceptCodeAcceptanceProposal` / `dropCodeAcceptanceProposal`: a person's answer to one proposal. Accepting
 *    writes the file (a new or changed item starts failing) and makes its criteria the approved ones. Needs work
 *    access to the project.
 *
 * States: `passing` (a run of its verify passed), `failing`, `unverified` (the file says passing with no run of the
 * server's behind it), `unapproved` (its criteria differ from what a person approved, or the list is not adopted yet),
 * `missing` (a person approved it and it is gone from the file: it counts as failing). `unverified` and `unapproved`
 * appear only while the list is enforced (`enforced`, the project's quality switch `acceptanceList`). A person reading
 * this view adopts a list nobody approved yet (its items, its init and smoke commands and its spec).
 */
import type { Id, IsoTimestamp } from './common.ts';
import { defineApi, endpoint, type RequestOptions } from './define.ts';

export const CODE_ACCEPTANCE_STATES = ['passing', 'failing', 'unverified', 'unapproved', 'missing'] as const;
export type CodeAcceptanceState = (typeof CODE_ACCEPTANCE_STATES)[number];

export const CODE_ACCEPTANCE_VERIFY_KINDS = ['command', 'check'] as const;
export type CodeAcceptanceVerifyKind = (typeof CODE_ACCEPTANCE_VERIFY_KINDS)[number];

export const CODE_ACCEPTANCE_PROPOSAL_STATUSES = ['pending', 'accepted', 'dropped'] as const;
export type CodeAcceptanceProposalStatus = (typeof CODE_ACCEPTANCE_PROPOSAL_STATUSES)[number];

export interface CodeAcceptanceVerify {
  readonly kind: CodeAcceptanceVerifyKind;
  /** The shell command, or the definition of done's check id. */
  readonly value: string;
}

export interface CodeAcceptanceRun {
  readonly passed: boolean;
  /** Null: it did not finish. */
  readonly exitCode: number | null;
  readonly at: IsoTimestamp;
  /** The end of its output. */
  readonly output: string;
}

export interface CodeAcceptanceItem {
  readonly id: string;
  readonly title: string;
  readonly verify: CodeAcceptanceVerify;
  readonly state: CodeAcceptanceState;
  /** Its criteria are the ones a person approved. */
  readonly approved: boolean;
  /** The server's newest run of its verify, or null. */
  readonly lastRun: CodeAcceptanceRun | null;
}

export interface CodeAcceptanceCriteria {
  readonly id: string;
  readonly title: string;
  readonly verify: CodeAcceptanceVerify;
}

/** A proposed new init or smoke command (`value` null: none). */
export interface CodeAcceptanceCommandChange {
  readonly value: string | null;
}

export interface CodeAcceptanceProposal {
  readonly id: Id;
  readonly reason: string;
  readonly add: readonly CodeAcceptanceCriteria[];
  readonly change: readonly CodeAcceptanceCriteria[];
  readonly remove: readonly string[];
  /** A new init command, or null: unchanged. */
  readonly init: CodeAcceptanceCommandChange | null;
  /** A new smoke command, or null: unchanged. */
  readonly smoke: CodeAcceptanceCommandChange | null;
  readonly status: CodeAcceptanceProposalStatus;
  /** The session that proposed it, or null. */
  readonly sessionId: string | null;
  readonly proposedAt: IsoTimestamp;
  readonly decidedAt: IsoTimestamp | null;
}

export interface CodeAcceptanceCounts {
  readonly total: number;
  readonly passing: number;
  readonly failing: number;
  readonly unverified: number;
  readonly unapproved: number;
  /** Approved items gone from the file (also counted in `failing`). */
  readonly missing: number;
}

export interface CodeAcceptanceView {
  readonly projectId: Id;
  /** The file's path in the repository (`.cuck/acceptance.json`). */
  readonly path: string;
  /** False: the project keeps no list yet. */
  readonly exists: boolean;
  /** Why the file is not a list (it is then shown empty), or null. */
  readonly error: string | null;
  /** Only the server's runs make an item passing (the project's quality switch `acceptanceList`). */
  readonly enforced: boolean;
  /** The approved init and smoke commands (what a session's start runs), else the file's before adoption. */
  readonly init: string | null;
  readonly smoke: string | null;
  /** The file's own init or smoke differ from the approved ones (a session runs the approved ones). */
  readonly commandsChanged: boolean;
  readonly items: readonly CodeAcceptanceItem[];
  readonly counts: CodeAcceptanceCounts;
  /** The frozen spec's text (as committed or adopted), or null. */
  readonly spec: string | null;
  /** The spec in the tree differs from that copy. */
  readonly specChanged: boolean;
  /** The pending proposals, then the last decided ones, newest first. */
  readonly proposals: readonly CodeAcceptanceProposal[];
  /** Whether the caller may accept or drop a proposal. */
  readonly canDecide: boolean;
}

export const acceptanceApi = defineApi({
  endpoints: {
    getCodeAcceptance: endpoint.get('/v1/code/projects/:projectId/acceptance').returns<CodeAcceptanceView>(),
    acceptCodeAcceptanceProposal: endpoint
      .post('/v1/code/projects/:projectId/acceptance/proposals/:proposalId/accept')
      .returns<CodeAcceptanceView>(),
    dropCodeAcceptanceProposal: endpoint
      .post('/v1/code/projects/:projectId/acceptance/proposals/:proposalId/drop')
      .returns<CodeAcceptanceView>(),
    // @gen:endpoints
  },
  client: ({ request }) => ({
    getCodeAcceptance: (projectId: Id, options?: RequestOptions) =>
      request('getCodeAcceptance', { path: { projectId } }, options),
    /** Applies the proposal to the file; its criteria become the approved ones. Work access. */
    acceptCodeAcceptanceProposal: (projectId: Id, proposalId: Id, options?: RequestOptions) =>
      request('acceptCodeAcceptanceProposal', { path: { projectId, proposalId } }, options),
    dropCodeAcceptanceProposal: (projectId: Id, proposalId: Id, options?: RequestOptions) =>
      request('dropCodeAcceptanceProposal', { path: { projectId, proposalId } }, options),
    // @gen:client
  }),
});
