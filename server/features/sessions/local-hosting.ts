/**
 * Which of a turn's own pieces local mode wires (L.4): the session service adds tools and extensions that read other
 * modules' tables; in local mode each is wired only while its module runs (../../core/running-modules.ts), so a turn
 * never fails on a table its app does not have, and a module joining LOCAL_MODULES (L.5–L.8) turns its piece on.
 * The old hosted build wires every piece, as before. The hosting's own pieces are in ./hosting.ts › `localHosting`.
 */
import type { AppServices } from '../../core/module.ts';
import { modulesRun } from '../../core/running-modules.ts';

export interface TurnPieces {
  /** Tools a session writes for itself (in memory and the project folder: no table). */
  readonly writtenTools: boolean;
  /** Skills, hooks and the tool library (A5.1, A5.2, A5.6). */
  readonly extensions: boolean;
  /** Web search and page reads under the blocks (A2.13, A4b.4). */
  readonly webTools: boolean;
  /** Outside MCP servers (A5.3). */
  readonly mcpServers: boolean;
  /** The routing ladder's model gate (A4b.4: blocked vendors). */
  readonly modelGate: boolean;
  /** `get_routing_stats` (A4b.10): learned routing for the agent to read. */
  readonly routingStats: boolean;
  /** `search_knowledge_bases`: the knowledge bases linked to the session's project (../knowledge-bases/tool.ts). */
  readonly knowledgeBases: boolean;
  /** The schedule tools over the app's scheduled runs (A5.5). */
  readonly schedules: boolean;
}

export function localTurnPieces(services: AppServices): TurnPieces {
  const runs = (ids: readonly string[]): boolean => modulesRun(services, ids);
  return {
    writtenTools: true,
    // The tool library's module id is `tool-library` (../tools/module.ts).
    extensions: runs(['skills', 'hooks', 'tool-library']),
    webTools: runs(['governance']),
    mcpServers: runs(['mcp-servers']),
    modelGate: runs(['governance']),
    routingStats: runs(['evaluations']),
    knowledgeBases: runs(['knowledge-bases']),
    schedules: runs(['schedules']),
  };
}
