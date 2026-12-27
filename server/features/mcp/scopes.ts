/**
 * The MCP server's scopes. Reads are always on (`code.read`, granted by being a connection at all); every WRITE scope
 * is its own opt-in, off when a connection is made (src/api/contract/mcp.ts › MCP_WRITE_SCOPES). The riskiest scopes
 * are kept apart: a connection that may rename a project does not thereby get sessions or machines.
 */
import { MCP_WRITE_SCOPES, type McpClient, type McpWriteScope } from '../../../src/api/contract/index.ts';

/** The read scope every connection holds. */
export const READ_SCOPE = 'code.read';

export type McpScope = typeof READ_SCOPE | McpWriteScope;

export const isWriteScope = (value: string): value is McpWriteScope =>
  (MCP_WRITE_SCOPES as readonly string[]).includes(value);

/**
 * The scopes a connection is offered tools for right now: reads, plus the granted write scopes unless something
 * takes writes away (the organisation forbids them, the client is claude.ai by its record or by what it says of
 * itself). Every rule here can only NARROW: nothing a client says widens a connection.
 */
export function effectiveScopes(input: {
  readonly granted: readonly McpWriteScope[];
  readonly client: McpClient;
  /** What the client called itself at `initialize` (untrusted: used only to narrow). */
  readonly clientName: string | null;
  readonly orgForbidsWrites: boolean;
}): ReadonlySet<McpScope> {
  const scopes = new Set<McpScope>([READ_SCOPE]);
  if (input.client === 'claude-ai' || input.orgForbidsWrites || namesClaudeAi(input.clientName)) return scopes;
  for (const scope of input.granted) scopes.add(scope);
  return scopes;
}

/** A client that calls itself claude.ai (the web connector) is read-only, whatever its record says. */
function namesClaudeAi(name: string | null): boolean {
  if (name === null) return false;
  const compact = name.toLowerCase().replace(/[^a-z]/g, '');
  return compact === 'claudeai' || compact.startsWith('claudeaiweb') || compact === 'claudeweb';
}
