/**
 * The approval card behind every write this module makes (a row change, ./changes.ts; a deployment's stop or
 * restart, ./control.ts), on the approvals module (../approvals/service.ts):
 *
 *  - a person-only card (`meta.personOnly`, its tool in PERSON_ONLY_TOOLS): no trust policy, mode or "always" grant
 *    answers it, and only the person's own press decides it (the launch token alone, a session's Bash, cannot);
 *  - it runs only when that press was made in this process (`takePersonDecision`), by a person the card's own rule
 *    allows at that moment (`mayDecide`: a manager of the organisation), and only once (the execute-once claim);
 *  - what happened is the card's execution (`done` with what changed, or `failed` with why), so the asker and an
 *    agent's `check_approval` read it there;
 *  - a card still pending when the app closes starts nothing, and the next launch cancels it.
 */
import type {
  ApprovalData,
  ApprovalPreview,
  ApprovalRequester,
  ApprovalRisk,
} from '../../../src/api/contract/index.ts';
import { principalFor } from '../../core/auth/person.ts';
import type { Principal } from '../../core/auth/principal.ts';
import type { AppServices } from '../../core/module.ts';
import { moduleRuns } from '../../core/running-modules.ts';
import { localPrincipal } from '../auth/local.ts';
import { approvalsDb } from '../approvals/repo.ts';
import {
  cancelApproval,
  claimExecution,
  completeExecution,
  createApproval,
  getApproval,
  takePersonDecision,
  viewerOf,
} from '../approvals/service.ts';

/** The tools this module files cards for (each in ../approvals/service.ts › PERSON_ONLY_TOOLS). */
export const CARD_TOOLS = ['database_change', 'deployment_control'] as const;
export type CardTool = (typeof CARD_TOOLS)[number];

export interface CardSpec {
  readonly tool: CardTool;
  readonly title: string;
  readonly reason: string | null;
  readonly args: ApprovalData;
  readonly preview: ApprovalPreview;
  readonly risk: ApprovalRisk;
  readonly requester: ApprovalRequester;
  readonly approveLabel: string;
  /** Whether the person who pressed may have it run (checked at the press, against their rights then). */
  mayDecide(decider: Principal): boolean;
  /** The change itself; what it answers is the card's result. Throws: the card records the failure. */
  run(): Promise<string>;
}

/** How often a waiting card is looked at (a proof shortens it). */
export const cardSeams: { pollMs: number } = { pollMs: 500 };

const lives = new WeakMap<AppServices, { closed: boolean; readonly waiting: Set<Promise<void>> }>();
const lifeOf = (services: AppServices) => {
  let life = lives.get(services);
  if (life === undefined) {
    life = { closed: false, waiting: new Set() };
    lives.set(services, life);
  }
  return life;
};

const IP = '127.0.0.1';
const say = (error: unknown): string => (error instanceof Error ? error.message : String(error)).slice(0, 1000);

/** Files the card and waits on it in the background; its approval's id. */
export async function fileCard(services: AppServices, principal: Principal, spec: CardSpec): Promise<string> {
  const db = approvalsDb(services.db);
  const viewer = viewerOf(principal);
  const created = await createApproval(
    db,
    services,
    viewer,
    {
      tool: spec.tool,
      title: spec.title,
      ...(spec.reason === null ? {} : { reason: spec.reason }),
      args: spec.args,
      preview: spec.preview,
      risk: spec.risk,
      source: spec.requester.kind === 'agent' ? 'agent' : 'databases',
      requester: spec.requester,
      actions: [
        { id: 'approve', effect: 'approve', label: spec.approveLabel },
        { id: 'reject', effect: 'reject', label: 'Decline' },
      ],
      meta: { personOnly: true },
    },
    IP,
  );
  const id = created.approval.id;
  const life = lifeOf(services);
  const waiting: Promise<void> = (async () => {
    for (;;) {
      if (life.closed) {
        await cancelApproval(db, services, viewer, id, IP).catch(() => undefined);
        takePersonDecision(id);
        return;
      }
      const approval = await getApproval(db, viewer, id).catch(() => null);
      if (approval === null) return;
      if (approval.status === 'pending') {
        await new Promise((resolve) => setTimeout(resolve, cardSeams.pollMs));
        continue;
      }
      const pressed = takePersonDecision(id);
      if (approval.status !== 'approved' || approval.decision?.effect !== 'approve') return;
      const by = approval.decision.decidedBy;
      const decider =
        by.kind === 'user' && by.id !== null
          ? await principalFor(services.db, by.id, services.now(), { orgId: principal.org?.id ?? null })
          : null;
      const allowed = pressed !== undefined && decider !== null && spec.mayDecide(decider);
      const token = { executionToken: created.executionToken };
      try {
        await claimExecution(
          db,
          services,
          viewer,
          id,
          { ...token, argsHash: approval.decision.approvedArgsHash ?? approval.argsHash },
          IP,
        );
      } catch (error) {
        services.log.warn(
          { err: error, approvalId: id },
          'databases: an accepted card could not be claimed; nothing ran',
        );
        return;
      }
      if (!allowed) {
        await completeExecution(
          db,
          services,
          viewer,
          id,
          { ...token, status: 'failed', error: 'Nothing ran: only a manager’s own press in the app runs this.' },
          IP,
        );
        return;
      }
      const outcome = await spec.run().then(
        (result) => ({ status: 'done' as const, result }),
        (error: unknown) => ({ status: 'failed' as const, error: say(error) }),
      );
      await completeExecution(db, services, viewer, id, { ...token, ...outcome }, IP).catch((error: unknown) => {
        services.log.warn({ err: error, approvalId: id }, 'databases: a card ran and its outcome could not be kept');
      });
      return;
    }
  })().catch((error: unknown) => {
    services.log.warn({ err: error, approvalId: id }, 'databases: a card stopped waiting');
  });
  life.waiting.add(waiting);
  void waiting.finally(() => life.waiting.delete(waiting));
  return id;
}

/** Every card still waiting, settled (a proof waits on this). */
export async function cardsIdle(services: AppServices): Promise<void> {
  await Promise.all([...lifeOf(services).waiting]);
}

/** The app is closing: waiting cards start nothing and are cancelled. */
export async function closeCards(services: AppServices): Promise<void> {
  const life = lifeOf(services);
  life.closed = true;
  await cardsIdle(services);
}

/** Cards a previous launch left pending: nothing would run them now, so they are cancelled. */
export async function cancelLeftoverCards(services: AppServices): Promise<void> {
  // Local mode may run without the approvals module (LOCAL_MODULES): then there is no card table and no card to cancel.
  if (!moduleRuns(services, 'approvals')) return;
  const db = approvalsDb(services.db);
  const rows = await db
    .selectFrom('approval_requests')
    .select('id')
    .where('tool', 'in', [...CARD_TOOLS])
    .where('status', '=', 'pending')
    .execute();
  if (rows.length === 0) return;
  const viewer = viewerOf(await localPrincipal(services.db, services.now()));
  for (const row of rows) await cancelApproval(db, services, viewer, row.id, IP).catch(() => undefined);
}
