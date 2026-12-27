/**
 * How a write runs once the connection is offered it (the first gate passed). Low-risk writes run at once (the
 * person's own permissions still decide inside the tool: the second gate). An approval-needing write does NOTHING
 * until the person says yes:
 *
 *  1. inside their MCP client, through elicitation, when the client offers it; or
 *  2. in the app: the call files an approval request (the approvals module: trust policies, routing, the
 *     execute-once token) and answers its id; calling again with `approvalId` runs exactly the approved arguments,
 *     once (claim, run, complete).
 *
 * Every write that ran is audited in the organisation it acted in as `mcp.write`, naming the connection.
 */
import type { ApprovalData } from '../../../src/api/contract/index.ts';
import { conflict, notFound } from '../../core/errors.ts';
import { open, seal } from '../../core/secrets/index.ts';
import { sealingKey } from '../accounts/context.ts';
import { approvalsDb } from '../approvals/repo.ts';
import { claimExecution, completeExecution, createApproval, hashArgs, viewerOf } from '../approvals/service.ts';
import type { ApprovalCard, McpTool, ToolContext } from './registry.ts';
import { mcpDb } from './repo.ts';

type Args = Readonly<Record<string, unknown>>;
const aadOf = (approvalId: string): string => `mcp-approval:${approvalId}`;

/** The arguments an approval is about: the call's own, without the approval it names. */
function approvalArgs(args: Args): ApprovalData {
  const rest: Record<string, unknown> = { ...args };
  delete rest['approvalId'];
  return rest;
}

async function audited(ctx: ToolContext, tool: McpTool, args: Args, how: 'direct' | 'client' | 'app', result: unknown) {
  const orgId = tool.orgOf === undefined ? null : await tool.orgOf(ctx, args);
  await ctx.as(orgId, (db, principal) =>
    ctx.services.hooks.recordAudit(db, {
      orgId: principal.org?.id ?? '',
      action: 'mcp.write',
      actorId: principal.userId,
      actorName: principal.displayName,
      targetKind: 'mcpConnection',
      targetId: ctx.connection.id,
      targetLabel: ctx.connection.label,
      ipAddress: ctx.ip,
      details: {
        via: 'mcp',
        client: ctx.connection.client,
        tool: tool.name,
        approvedIn: how,
        args: approvalArgs(args),
      },
    }),
  );
  return result;
}

/** Runs a write the connection was offered. */
export async function runWrite(ctx: ToolContext, tool: McpTool, args: Args): Promise<unknown> {
  if (tool.approval !== 'required' || ctx.seams.mutant === 'skip-approval') {
    return audited(ctx, tool, args, 'direct', await tool.run(ctx, args));
  }
  const approvalId = typeof args['approvalId'] === 'string' ? args['approvalId'] : null;
  if (approvalId !== null) return runApproved(ctx, tool, approvalId, args);
  const card = tool.approvalCard?.(args);
  if (card === undefined) throw conflict('This write cannot be approved.');
  if (ctx.elicit !== null) {
    const answer = await ctx.elicit({
      message: `${card.title}. ${ctx.connection.label} asks to do this as you. Approve?`,
      requestedSchema: {
        type: 'object',
        properties: { approve: { type: 'boolean', title: 'Approve', default: false } },
        required: ['approve'],
      },
    });
    if (answer.action !== 'accept' || answer.content?.['approve'] !== true) {
      return { done: false, declined: true, message: 'The person did not approve it; nothing was changed.' };
    }
    return audited(ctx, tool, args, 'client', await tool.run(ctx, args));
  }
  return fileApproval(ctx, tool, args, card);
}

async function fileApproval(ctx: ToolContext, tool: McpTool, args: Args, card: ApprovalCard): Promise<unknown> {
  const orgId = tool.orgOf === undefined ? null : await tool.orgOf(ctx, args);
  const filed = await ctx.as(orgId, async (db, principal) => {
    const created = await createApproval(
      approvalsDb(db),
      ctx.services,
      viewerOf(principal),
      {
        tool: `mcp.${tool.name}`,
        title: card.title,
        reason: `${ctx.connection.label} (a Claude Code connection) asks to do this as you.`,
        args: approvalArgs(args),
        preview: card.preview,
        risk: card.risk,
        source: 'mcp',
        requester: {
          kind: 'agent',
          id: `mcp:${ctx.connection.id}`,
          name: ctx.connection.label,
          ownerId: principal.userId,
        },
        meta: { connectionId: ctx.connection.id },
      },
      ctx.ip,
    );
    await mcpDb(db)
      .insertInto('mcp_pending_writes')
      .values({
        approval_id: created.approval.id,
        connection_id: ctx.connection.id,
        user_id: principal.userId,
        org_id: principal.org?.id ?? '',
        tool: tool.name,
        token_sealed: seal(sealingKey(ctx.services), aadOf(created.approval.id), created.executionToken),
        created_at: ctx.services.now(),
        done_at: null,
      })
      .execute();
    return created.approval;
  });
  // A trust policy (or an "always" grant) may approve it at once: then it runs now, still exactly once.
  if (filed.status === 'approved') return runApproved(ctx, tool, filed.id, args);
  return {
    done: false,
    status: filed.status,
    approvalId: filed.id,
    message:
      'Nothing was changed yet. The person was asked in the app (Approvals). Call check_approval, then this tool again with approvalId once it is approved.',
  };
}

async function runApproved(ctx: ToolContext, tool: McpTool, approvalId: string, args: Args): Promise<unknown> {
  // System scope: which organisation and connection the approval belongs to; everything after runs as the person.
  const pending = await mcpDb(ctx.services.db)
    .selectFrom('mcp_pending_writes')
    .selectAll()
    .where('approval_id', '=', approvalId)
    .executeTakeFirst();
  if (pending?.connection_id !== ctx.connection.id || pending.tool !== tool.name) {
    throw notFound('The approval');
  }
  const token = open(sealingKey(ctx.services), aadOf(approvalId), pending.token_sealed);
  // 1. Claim (commits): from here a second call is refused as already executed.
  const approved = await ctx.as(pending.org_id, async (db, principal) => {
    const claim = await claimExecution(
      approvalsDb(db),
      ctx.services,
      viewerOf(principal),
      approvalId,
      { executionToken: token, argsHash: hashArgs(approvalArgs(args)) },
      ctx.ip,
    );
    return claim.args;
  });
  // 2. Run exactly the approved arguments (an approver may have edited them within the form).
  const parsed = tool.input.parse(approved) as Args;
  let result: unknown;
  let failure: string | null = null;
  try {
    result = await tool.run(ctx, parsed);
  } catch (error) {
    failure = error instanceof Error ? error.message : 'failed';
    throw error;
  } finally {
    // 3. Complete, whatever happened.
    await ctx.as(pending.org_id, async (db, principal) => {
      await completeExecution(
        approvalsDb(db),
        ctx.services,
        viewerOf(principal),
        approvalId,
        {
          executionToken: token,
          status: failure === null ? 'done' : 'failed',
          ...(failure === null ? {} : { error: failure }),
        },
        ctx.ip,
      );
      await mcpDb(db)
        .updateTable('mcp_pending_writes')
        .set({ done_at: ctx.services.now() })
        .where('approval_id', '=', approvalId)
        .execute();
    });
  }
  return audited(ctx, tool, parsed, 'app', result);
}
