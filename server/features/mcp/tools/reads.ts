/**
 * The other read tools (A4e.10): who this connection is, the AI accounts the person may use (accounts, pools,
 * "Billed to", NEVER a secret), and the state of an approval this connection asked for.
 */
import * as z from 'zod';
import type { AiAccount } from '../../../../src/api/contract/index.ts';
import { notFound } from '../../../core/errors.ts';
import { isUuid } from '../../../core/ids.ts';
import { actorOf, envOf } from '../../accounts/context.ts';
import { billedTo, listAccounts, listPools } from '../../accounts/service.ts';
import { findDeployCardApproval } from '../../deploys/card-lookup.ts';
import { approvalsDb } from '../../approvals/repo.ts';
import { getApproval, viewerOf } from '../../approvals/service.ts';
import { membershipsFor } from '../local.ts';
import { mcpDb } from '../repo.ts';
import type { McpTool } from '../registry.ts';
import { placeOf } from './projects.ts';

const uuid = z.string().refine(isUuid, 'not an id');

const none = z.object({});

export const whoamiTool: McpTool<typeof none> = {
  name: 'whoami',
  title: 'Who am I',
  description: 'This connection: whose it is, the projects it reaches, and the scopes it holds (what it may change).',
  input: none,
  kind: 'read',
  async run(ctx) {
    // System scope: the person's own memberships, to name the workspaces the connection already lists by id (the
    // app's one, locally: the field said "organisations", a word this local-only app no longer uses).
    const memberships = await membershipsFor(ctx.services, ctx.connection.userId);
    const person = await mcpDb(ctx.services.db)
      .selectFrom('users')
      .select(['id', 'display_name', 'email'])
      .where('id', '=', ctx.connection.userId)
      .executeTakeFirst();
    return {
      // Whose connection it is (in local mode, the person of this machine).
      user: person === undefined ? null : { id: person.id, displayName: person.display_name, email: person.email },
      connection: { id: ctx.connection.id, label: ctx.connection.label, client: ctx.connection.client },
      workspaces: memberships
        .filter((row) => ctx.connection.orgIds.includes(row.orgId))
        .map((row) => ({ id: row.orgId, name: row.name, roleId: row.roleId })),
      projectIds: ctx.connection.projectIds,
      everyProject: ctx.connection.everyProject === true,
      writeScopes: ctx.connection.writeScopes,
    };
  },
};

/** An account as an AI may see it: no key, and no part of one (the hint is the key's last characters). */
function withoutSecret(account: AiAccount) {
  return {
    id: account.id,
    label: account.label,
    kind: account.kind,
    vendor: account.vendor,
    scope: account.scope,
    ownerUserId: account.ownerUserId,
    baseUrl: account.baseUrl,
    serves: account.serves,
    status: account.status,
    budget: account.budget,
    rules: account.rules,
    createdAt: account.createdAt,
  };
}

const accountsArg = z.object({
  orgId: uuid.optional().describe('Leave it out: this app has one workspace.'),
  projectId: uuid.optional().describe('Also answer which account this project’s work is billed to.'),
});

export const getAiAccountsTool: McpTool<typeof accountsArg> = {
  name: 'get_ai_accounts',
  title: 'AI accounts',
  description:
    'The AI accounts the person may use, the pools that decide which account pays for which work, and, for a project, which account its work is billed to. Never a key or any part of one.',
  input: accountsArg,
  kind: 'read',
  async run(ctx, args) {
    const orgId = args.projectId === undefined ? (args.orgId ?? null) : (await placeOf(ctx, args.projectId)).org_id;
    return ctx.as(orgId ?? args.orgId ?? null, async (db, principal) => {
      const env = envOf({ db }, ctx.services);
      const actor = actorOf(principal);
      const { accounts } = await listAccounts(env, actor);
      const { pools } = await listPools(env, actor);
      return {
        orgId: actor.orgId,
        accounts: ctx.seams.mutant === 'pass-hint' ? accounts : accounts.map(withoutSecret),
        pools,
        billedTo: args.projectId === undefined ? null : await billedTo(env, actor, { projectId: args.projectId }),
      };
    });
  },
};

/** A write's approval id, or a deploy card's (`deploy-<uuid>` as request_deploy returned it, or the uuid after it). */
const approvalId = z
  .string()
  .refine((id) => isUuid(id) || (id.startsWith('deploy-') && isUuid(id.slice('deploy-'.length))), 'not an id');
const approvalArg = z.object({ approvalId });

export const checkApprovalTool: McpTool<typeof approvalArg> = {
  name: 'check_approval',
  title: 'Check an approval',
  description:
    'The state of an approval this connection asked for (pending, approved, rejected, expired, done). Call the write again with its approvalId once it is approved. Also answers for a deploy card this session filed with request_deploy (its id, with or without the "deploy-" prefix; a withdrawn or superseded card reads cancelled).',
  input: approvalArg,
  kind: 'read',
  async run(ctx, args) {
    // System scope: which organisation the pending write belongs to; the approval itself is read as the person.
    const pending = isUuid(args.approvalId)
      ? await mcpDb(ctx.services.db)
          .selectFrom('mcp_pending_writes')
          .select(['org_id', 'tool', 'done_at'])
          .where('approval_id', '=', args.approvalId)
          .where('connection_id', '=', ctx.connection.id)
          .executeTakeFirst()
      : undefined;
    if (pending === undefined) {
      // A deploy card: filed by the deploy desk for this session, under the desk's own id (../../deploys/card-lookup.ts).
      const card = await findDeployCardApproval(ctx.services.db, ctx.sessionId, args.approvalId);
      if (card === null) throw notFound('The approval');
      return ctx.as(card.orgId, async (db, principal) => {
        const approval = await getApproval(approvalsDb(db), viewerOf(principal), card.id);
        return {
          approvalId: args.approvalId,
          tool: 'request_deploy',
          status: approval.status,
          done: approval.status !== 'pending',
        };
      });
    }
    return ctx.as(pending.org_id, async (db, principal) => {
      const approval = await getApproval(approvalsDb(db), viewerOf(principal), args.approvalId);
      return { approvalId: approval.id, tool: pending.tool, status: approval.status, done: pending.done_at !== null };
    });
  },
};
