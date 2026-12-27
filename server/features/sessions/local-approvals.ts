/**
 * A session's permission prompts in local mode (L.4): the one person is often not looking at the Code tab (the app in
 * the background, the LAN page on a phone), so a prompt is ALSO filed as an approval request (server/features/
 * approvals): it waits in the approvals center, its in-app notification says so, and the realtime socket announces it.
 * Whichever answer comes first decides the card: the approval's (`respondToApproval`: Allow once, Allow for this
 * session, Deny) or the card's own on the Code tab (`respondCodePermission`, which then cancels the approval so it
 * leaves the center). An approval that expires, is rejected or is cancelled elsewhere denies.
 *
 * The old hosted build keeps its prompts on the session (its inbox is the attention module's `permission:<id>` items), and a
 * local app without the approvals module asks on the card only.
 */
import type { PermissionDecision } from '../../../packages/tool-host/src/protocol/index.ts';
import type { ApprovalActionDef, PermissionRequestPart } from '../../../src/api/contract/index.ts';
import type { Principal } from '../../core/auth/principal.ts';
import { withTenant } from '../../core/db/tenancy.ts';
import type { AppServices } from '../../core/module.ts';
import { moduleRuns } from '../../core/running-modules.ts';
import { approvalsDb } from '../approvals/repo.ts';
import { cancelApproval, createApproval, getApproval, viewerOf } from '../approvals/service.ts';

/** The buttons an agent's prompt offers in the approvals center, one per card option. */
export const PROMPT_ACTIONS: readonly ApprovalActionDef[] = [
  { id: 'allow_once', effect: 'approve', label: 'Allow once' },
  { id: 'allow_session', effect: 'approve', label: 'Allow this kind for the rest of the session' },
  { id: 'deny', effect: 'reject', label: 'Deny' },
];

/** The approval's source: an agent session's prompt. */
export const PROMPT_SOURCE = 'agent';
const POLL_MS = 250;
const IP = '127.0.0.1';

/** Mutants of the verifier (verify-local-agent-loop): a prompt that never waits for the person. */
let bypass = false;
export function setPromptBypass(on: boolean): void {
  bypass = on;
}
export const promptBypassed = (): boolean => bypass;

/** Whether this app files prompts as approvals: with the approvals module. */
export const promptsFileApprovals = (services: AppServices): boolean => moduleRuns(services, 'approvals');

export interface FiledPrompt {
  /** The approval request's id. */
  readonly approvalId: string;
  /** Resolves with the approval's decision once it is decided (approve: the action's; anything else: deny). */
  readonly decided: Promise<PermissionDecision>;
  /** The card was answered on the session: the approval is cancelled (it leaves the center) and polling stops. */
  answeredOnCard(): void;
  /** The turn stopped: polling stops and the approval is cancelled. */
  abandon(): void;
}

const decisionOf = (actionId: string | null | undefined): PermissionDecision =>
  actionId === 'allow_session' ? 'allow_session' : actionId === 'allow_once' ? 'allow_once' : 'deny';

/** Files `part` (a session's pending permission card) as an approval request for `principal`. */
export async function filePrompt(
  services: AppServices,
  principal: Principal,
  session: { readonly id: string; readonly title: string },
  part: PermissionRequestPart,
): Promise<FiledPrompt> {
  const viewer = viewerOf(principal);
  const tenant = { userId: principal.userId, orgId: viewer.orgId };
  // The reviewer's reason is `part.reason`; a card from before that field carried it after the target
  // (`<cmd> (reviewer: <why>)`): split it back out.
  const asked = part.reason === undefined ? /^([\s\S]*?) \(reviewer: ([\s\S]*)\)$/.exec(part.target) : null;
  const reviewer = part.reason ?? asked?.[2] ?? null;
  const target = asked?.[1] ?? part.target;
  const why = reviewer === null ? '' : ` Reviewer: ${reviewer}`;
  const created = await withTenant(services.db, tenant, (db) =>
    createApproval(
      approvalsDb(db),
      services,
      viewer,
      {
        tool: `session.${part.action}`,
        title: `${part.tool}: ${target}${reviewer === null ? '' : ` | Reviewer: ${reviewer}`}`.slice(0, 200),
        // The reviewer's words come FIRST: a long command used to push them past the 500-character cap (13 cards on
        // apphost lost their reason). The whole verdict is also kept on its own, uncut (`meta.reviewer`).
        reason:
          `${why === '' ? '' : `${why.trim()} `}Your agent session "${session.title}" asks to ${part.action === 'execute' ? 'run' : part.action} ${target}.`.slice(
            0,
            500,
          ),
        args: { tool: part.tool, target, sessionId: session.id, requestId: part.id },
        preview:
          part.action === 'execute'
            ? { kind: 'command', data: { command: target, cwd: part.cwd, ...(reviewer === null ? {} : { reviewer }) } }
            : { kind: 'key_value', data: { tool: part.tool, target, ...(reviewer === null ? {} : { reviewer }) } },
        risk: 'medium',
        source: PROMPT_SOURCE,
        requester: { kind: 'agent', id: session.id, name: session.title, ownerId: principal.userId },
        conversationId: session.id,
        actions: PROMPT_ACTIONS,
        assignee: { kind: 'user', id: principal.userId, name: principal.displayName },
        meta: { sessionId: session.id, permissionRequestId: part.id, ...(reviewer === null ? {} : { reviewer }) },
      },
      IP,
    ),
  );
  const approvalId = created.approval.id;
  let settled = false;
  let timer: NodeJS.Timeout | null = null;
  const stop = (): void => {
    settled = true;
    if (timer !== null) clearTimeout(timer);
  };
  const cancel = (): void => {
    void withTenant(services.db, tenant, (db) =>
      cancelApproval(approvalsDb(db), services, viewer, approvalId, IP),
    ).catch(
      () => undefined, // decided meanwhile, or gone: nothing to take back
    );
  };
  const decided = new Promise<PermissionDecision>((resolve) => {
    const first = created.approval;
    if (first.status !== 'pending') {
      stop();
      resolve(first.status === 'approved' ? decisionOf(first.decision?.actionId) : 'deny');
      return;
    }
    const poll = (): void => {
      if (settled) return;
      void withTenant(services.db, tenant, (db) => getApproval(approvalsDb(db), viewer, approvalId))
        .then((approval) => {
          if (settled) return;
          if (approval.status === 'pending') {
            timer = setTimeout(poll, POLL_MS);
            return;
          }
          stop();
          resolve(approval.status === 'approved' ? decisionOf(approval.decision?.actionId) : 'deny');
        })
        .catch((error: unknown) => {
          if (settled) return;
          services.log.warn({ err: error, approvalId }, 'sessions: a prompt approval could not be read');
          timer = setTimeout(poll, POLL_MS * 4);
        });
    };
    timer = setTimeout(poll, POLL_MS);
  });
  return {
    approvalId,
    decided,
    answeredOnCard() {
      if (settled) return;
      stop();
      cancel();
    },
    abandon() {
      if (settled) return;
      stop();
      cancel();
    },
  };
}
