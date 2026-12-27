/**
 * A project's definition of done over the API (A2b.3, A2b.4; DESIGN § Long-horizon › Additions 3, § Project
 * initialization): how work is checked (tests, a build, a preview, a custom command, the invariants), which checks must
 * pass, whether mutation testing runs, and what the verifier said about recent tasks. The shapes are cc27's
 * (./done.ts); the endpoints are lane cc30's.
 *
 *  - Versioned: every save is a new version, and the verifier reads the current one at each check, so a change made
 *    while a task runs applies at its next check. A save names the version it was edited from (`baseVersion`); a
 *    newer one answers `conflict` and changes nothing.
 *  - Proposed by `/init`: the commands it PROVED (ran in the sandbox, exited 0) become a draft (`source: 'prover'`)
 *    that a person accepts or drops; an unproven command is listed with why, never put in the draft.
 *  - Who: whoever can see the project reads it; whoever may work in it saves, proposes and accepts.
 */
import type { Id, IsoTimestamp } from './common.ts';
import type { DoneCheck, DoneDefinition, VerifierVerdict } from './done.ts';
import type { CodeInitCommand } from './knowledge.ts';
import { defineApi, endpoint, type RequestOptions } from './define.ts';

export interface CodeDoneVersion {
  readonly version: number;
  readonly source: DoneDefinition['source'];
  readonly updatedAt: IsoTimestamp;
  /** Who saved it (null: the prover, or a person since deleted). */
  readonly updatedBy: Id | null;
}

export interface CodeDoneProposal {
  readonly definition: DoneDefinition;
  /** Commands `/init` found but could not prove, with why: left out of the draft. */
  readonly unproven: readonly { readonly command: string; readonly note: string }[];
  readonly proposedAt: IsoTimestamp;
}

export interface CodeDoneView {
  readonly projectId: Id;
  /** The current definition; null when the project has none yet. */
  readonly definition: DoneDefinition | null;
  /** Every version, newest first. */
  readonly versions: readonly CodeDoneVersion[];
  readonly proposal: CodeDoneProposal | null;
  /** The verifier's latest verdicts on this project's tasks, newest first (at most ten). */
  readonly verdicts: readonly VerifierVerdict[];
  readonly canEdit: boolean;
}

export interface UpdateCodeDoneRequest {
  readonly checks: readonly DoneCheck[];
  readonly required: readonly Id[];
  readonly mutation: DoneDefinition['mutation'];
  /** The version this edit started from; null for the first one. */
  readonly baseVersion: number | null;
}

export interface ProposeCodeDoneRequest {
  /** The commands an `/init` run reported (CodeInitProposal.commands). */
  readonly commands: readonly CodeInitCommand[];
}

export const doneDefinitionsApi = defineApi({
  endpoints: {
    getCodeDoneDefinition: endpoint.get('/v1/code/projects/:projectId/done').returns<CodeDoneView>(),
    updateCodeDoneDefinition: endpoint
      .put('/v1/code/projects/:projectId/done')
      .body<UpdateCodeDoneRequest>()
      .returns<CodeDoneView>(),
    proposeCodeDoneDefinition: endpoint
      .post('/v1/code/projects/:projectId/done/proposal')
      .body<ProposeCodeDoneRequest>()
      .returns<CodeDoneView>(),
    acceptCodeDoneProposal: endpoint.post('/v1/code/projects/:projectId/done/proposal/accept').returns<CodeDoneView>(),
    dropCodeDoneProposal: endpoint.delete('/v1/code/projects/:projectId/done/proposal').returns<CodeDoneView>(),
    // @gen:endpoints
  },
  client: ({ request }) => ({
    getCodeDoneDefinition: (projectId: Id, options?: RequestOptions) =>
      request('getCodeDoneDefinition', { path: { projectId } }, options),
    /** Saves a new version; `conflict` when someone saved a newer one since `baseVersion`. */
    updateCodeDoneDefinition: (projectId: Id, body: UpdateCodeDoneRequest, options?: RequestOptions) =>
      request('updateCodeDoneDefinition', { path: { projectId }, body }, options),
    /** Drafts a definition from what `/init` proved; it applies only when accepted. */
    proposeCodeDoneDefinition: (projectId: Id, body: ProposeCodeDoneRequest, options?: RequestOptions) =>
      request('proposeCodeDoneDefinition', { path: { projectId }, body }, options),
    acceptCodeDoneProposal: (projectId: Id, options?: RequestOptions) =>
      request('acceptCodeDoneProposal', { path: { projectId } }, options),
    dropCodeDoneProposal: (projectId: Id, options?: RequestOptions) =>
      request('dropCodeDoneProposal', { path: { projectId } }, options),
    // @gen:client
  }),
});
