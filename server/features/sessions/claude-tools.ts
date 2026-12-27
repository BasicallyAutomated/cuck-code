/**
 * This app's MCP tools, lent to ONE Claude Code run of a session (2026-11-20: Claude Code and this app
 *; 2026-11-22: Claude Code inside this
 * app should have everything it has outside it). The run's own loopback MCP server (../engines/tools-bridge.ts) serves
 * them beside the machines tools: EVERY tool of the `/mcp` catalogue (../mcp/catalogue.ts: the memory, the project
 * documents, the sessions, the projects, the AI accounts, approvals, the working trees and `ask_human`), the same tool
 * objects, so a note Claude Code writes in a run is a note of this app's under the same rules, whichever way it came.
 *
 * Each runs as the session's person through a connection of the run's own that reaches only the session's project:
 * a run in project A cannot read project B's sessions or write B's notes. Reads and `ask_human` are pre-allowed; a
 * write comes to the run's permission gate like any action (the session's mode decides it, Plan refuses it), then runs
 * as `/mcp` runs it (../mcp/writes.ts › `runWrite`: audited as `mcp.write`). A write that needs the person's approval
 * on `/mcp` (`wipe_worktree`) needs it here too, whatever the session's mode: it is asked as one more card in the
 * session (the run's "client" asking inside itself), and nothing happens until the person allows it. A run that cannot
 * ask (no card to show) refuses such a write instead.
 */
import { MCP_WRITE_SCOPES } from '../../../src/api/contract/index.ts';
import type { Principal } from '../../core/auth/principal.ts';
import { withTenant } from '../../core/db/tenancy.ts';
import { HttpError } from '../../core/errors.ts';
import type { AppServices } from '../../core/module.ts';
import type { BridgedTool } from '../engines/tools-bridge.ts';
import { MCP_TOOLS } from '../mcp/catalogue.ts';
import type { LiveConnection } from '../mcp/connections.ts';
import type { McpTool, ToolContext } from '../mcp/registry.ts';
import { runWrite } from '../mcp/writes.ts';
import * as z from 'zod';

/**
 * The MCP tools a session's Claude Code run is lent: the whole `/mcp` catalogue, in its order. Read when a run starts,
 * never at load: the catalogue's tools import the sessions' modules, which import this one.
 */
export const runMcpTools = (): readonly McpTool[] => MCP_TOOLS;

/**
 * Asks the session's person to approve one write (a card in the session; true: allowed). The run's elicitation leg:
 * what `/mcp` asks inside the client, an engine run asks in the session it answers.
 */
export type RunApprover = (request: { readonly tool: string; readonly title: string }) => Promise<boolean>;

/** The run's own connection: the session's person, only its project, every write scope (the gate still asks). */
export function runConnection(principal: Principal, run: { readonly sessionId: string; readonly projectId: string }) {
  const connection: LiveConnection = {
    id: `run:${run.sessionId}`,
    userId: principal.userId,
    label: 'Claude Code run',
    client: 'claude-code',
    writeScopes: [...MCP_WRITE_SCOPES],
    orgIds: principal.org === null ? [] : [principal.org.id],
    projectIds: [run.projectId],
    everyProject: false,
  };
  return connection;
}

/** One MCP tool as the run's bridge serves it: its arguments checked by its schema, run as the session's person. */
export function bridgedMcpTool(
  services: AppServices,
  principal: Principal,
  run: { readonly sessionId: string; readonly projectId: string },
  tool: McpTool,
  approve: RunApprover | null = null,
): BridgedTool {
  const base: ToolContext = {
    connection: runConnection(principal, run),
    services,
    seams: {},
    ip: '127.0.0.1',
    as: (_orgId, fn) =>
      withTenant(services.db, { userId: principal.userId, orgId: principal.org?.id ?? null }, (db) =>
        fn(db, principal),
      ),
    elicit: null,
    projectId: run.projectId,
    sessionId: run.sessionId,
  };
  // A write's approval is a card in the session: the elicitation `runWrite` asks (accept with `approve: true`).
  const ctx: ToolContext =
    tool.kind === 'write' && approve !== null
      ? {
          ...base,
          elicit: async (request) =>
            (await approve({ tool: tool.name, title: request.message }))
              ? { action: 'accept', content: { approve: true } }
              : { action: 'decline' },
        }
      : base;
  return {
    name: tool.name,
    description: tool.description,
    inputSchema: z.toJSONSchema(tool.input, { io: 'input' }),
    // `ask_human` changes nothing (it asks); only a write comes to the run's gate.
    readOnly: tool.kind !== 'write',
    async call(input) {
      const args = tool.input.safeParse(input ?? {});
      if (!args.success) return { ok: false, message: `Invalid arguments: ${z.prettifyError(args.error)}` };
      try {
        if (tool.kind !== 'write') return { ok: true, value: await tool.run(ctx, args.data) };
        if (tool.approval === 'required' && ctx.elicit === null)
          return {
            ok: false,
            message: `${tool.name} needs the person's approval, which this run cannot ask for. Ask them to do it in the app.`,
          };
        return { ok: true, value: await runWrite(ctx, tool, args.data as Readonly<Record<string, unknown>>) };
      } catch (error) {
        if (error instanceof HttpError) return { ok: false, message: `${error.code}: ${error.message}` };
        throw error;
      }
    },
  };
}

/**
 * This app's MCP tools for one run of `run.sessionId` (none without an organisation to act in). `approve` asks the
 * session's person about a write that needs approval; absent, such a write is refused (never run unasked).
 */
export function memoryToolsForRun(
  services: AppServices,
  principal: Principal,
  run: { readonly sessionId: string; readonly projectId: string },
  approve: RunApprover | null = null,
): readonly BridgedTool[] {
  if (principal.org === null) return [];
  return runMcpTools().map((tool) => bridgedMcpTool(services, principal, run, tool, approve));
}
