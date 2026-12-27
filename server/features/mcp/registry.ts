/**
 * The MCP tool registry and its boot assertion: EVERY WRITE DECLARES THE SCOPE THAT OFFERS IT, and a connection
 * without that scope never sees it (design § 1b › Architecture change). Reads and `ask_human` declare none. Operator
 * tools (break-glass SQL, fleet shells, impersonation, sign-in and session procedures) are refused outright: the
 * registry will not start with one, whatever it declares (§ 1b › Never through the connector in v1).
 *
 * Two gates on every write: the connection's scopes decide whether the tool is offered at all (here); the person's own
 * permissions decide whether THIS call may run (inside the tool, through the same service the app's route calls).
 */
import type * as z from 'zod';
import type { ApprovalPreview, ApprovalRisk, McpWriteScope } from '../../../src/api/contract/index.ts';
import type { Principal } from '../../core/auth/principal.ts';
import type { CoreTables } from '../../core/db/database.ts';
import type { AppServices } from '../../core/module.ts';
import type { Kysely } from 'kysely';
import { isWriteScope, type McpScope } from './scopes.ts';
import type { McpSeams } from './seams.ts';
import type { LiveConnection } from './connections.ts';

export type McpToolKind = 'read' | 'write' | 'ask';

/** What the client answers an elicitation with (MCP `elicitation/create`). */
export interface ElicitResult {
  readonly action: 'accept' | 'decline' | 'cancel';
  readonly content?: Readonly<Record<string, string | number | boolean>>;
}

export interface ElicitRequest {
  readonly message: string;
  /** A flat JSON Schema object (MCP elicitation allows primitive properties only). */
  readonly requestedSchema: Readonly<Record<string, unknown>>;
}

export interface ToolContext {
  readonly connection: LiveConnection;
  readonly services: AppServices;
  readonly seams: McpSeams;
  readonly ip: string;
  /** Runs `fn` as the person in `orgId` (null: the connection's first organisation), in their tenant transaction. */
  as<T>(orgId: string | null, fn: (db: Kysely<CoreTables>, principal: Principal) => Promise<T>): Promise<T>;
  /** Asks the person inside their MCP client; null when the client did not offer elicitation or cannot stream. */
  readonly elicit: ((request: ElicitRequest) => Promise<ElicitResult>) | null;
  /**
   * Set when the call comes from a Claude Code run of one of this app's sessions (../sessions/claude-tools.ts): the
   * project it works in (the default where a tool takes a project) and the session (a note's or a document's
   * provenance). Absent on the `/mcp` endpoint.
   */
  readonly projectId?: string;
  readonly sessionId?: string;
  /**
   * The folder of the project the caller works in (root-relative, null: the root), when it said (`<command> mcp
   * --project <id>` run by Claude Code in a subfolder or a worktree, cc/areas-link). Context only, never access.
   */
  readonly focusPath?: string | null;
}

/** What an approval request for a write shows the person. */
export interface ApprovalCard {
  readonly title: string;
  readonly risk: ApprovalRisk;
  readonly preview: ApprovalPreview;
}

export interface McpTool<S extends z.ZodType = z.ZodType> {
  readonly name: string;
  readonly title: string;
  readonly description: string;
  readonly input: S;
  readonly kind: McpToolKind;
  /** A write's scope (required for writes, refused on anything else). */
  readonly scope?: McpWriteScope;
  /** Set on an operator tool, which the registry refuses (a tripwire for a later author). */
  readonly operator?: true;
  /** Writes only: `required` asks the person before anything happens (elicitation, else the approvals inbox). */
  readonly approval?: 'required' | 'none';
  /** What an approval shows (required when `approval` is `required`). */
  approvalCard?(args: z.output<S>): ApprovalCard;
  /** Writes only: the organisation the call acts in (null: the connection's first), for its audit and approval. */
  orgOf?(ctx: ToolContext, args: z.output<S>): Promise<string | null>;
  run(ctx: ToolContext, args: z.output<S>): Promise<unknown>;
}

/** Names an operator tool might go by: refused even when a tool forgets `operator: true`. */
export const OPERATOR_TOOL_NAMES: ReadonlySet<string> = new Set([
  'run_sql',
  'break_glass_sql',
  'call_procedure',
  'fleet_shell',
  'run_shell',
  'impersonate',
  'start_impersonation',
  'sign_in',
  'sign_out',
  'create_session_token',
  'grant_server_permission',
  'operator_session',
]);

const NAME = /^[a-z][a-z0-9_]{1,63}$/;

export class McpRegistry {
  readonly tools: readonly McpTool[];

  constructor(tools: readonly McpTool[], seams: McpSeams = {}) {
    if (seams.mutant !== 'admit-operator') assertCatalogue(tools);
    this.tools = tools;
  }

  /** The tools a connection holding `scopes` is offered (the first gate). */
  offered(scopes: ReadonlySet<McpScope>, seams: McpSeams): readonly McpTool[] {
    if (seams.mutant === 'offer-all') return this.tools;
    return this.tools.filter((tool) => tool.kind !== 'write' || (tool.scope !== undefined && scopes.has(tool.scope)));
  }

  /** The tool `name` if this connection is offered it, else undefined (never "exists but forbidden"). */
  find(name: string, scopes: ReadonlySet<McpScope>, seams: McpSeams): McpTool | undefined {
    return this.offered(scopes, seams).find((tool) => tool.name === name);
  }
}

/** The boot assertion. Throws with every problem listed, so a bad catalogue never starts. */
export function assertCatalogue(tools: readonly McpTool[]): void {
  const problems: string[] = [];
  const seen = new Set<string>();
  for (const tool of tools) {
    if (!NAME.test(tool.name)) problems.push(`${tool.name}: not a tool name`);
    if (seen.has(tool.name)) problems.push(`${tool.name}: listed twice`);
    seen.add(tool.name);
    if (tool.operator === true || OPERATOR_TOOL_NAMES.has(tool.name)) {
      problems.push(`${tool.name}: operator tools are never offered through MCP`);
    }
    if (tool.kind === 'write') {
      if (tool.scope === undefined || !isWriteScope(tool.scope))
        problems.push(`${tool.name}: a write must declare its scope`);
      if (tool.orgOf === undefined) problems.push(`${tool.name}: a write must say which organisation it acts in`);
      if (tool.approval === 'required' && tool.approvalCard === undefined) {
        problems.push(`${tool.name}: an approval-needing write must describe its approval`);
      }
    } else if (tool.scope !== undefined || tool.approval !== undefined) {
      problems.push(`${tool.name}: only a write declares a scope or an approval`);
    }
  }
  if (problems.length > 0) throw new Error(`mcp: the tool catalogue is refused:\n  ${problems.join('\n  ')}`);
}
