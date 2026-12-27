/**
 * What MCP servers add to a project sandbox's egress policy (A5.3, over A4b.3's proxy): the hosts DECLARED by the
 * servers the project may use (enabled, and allowed by ./rules.ts), and nothing else. A stdio server runs in the
 * sandbox and an HTTP server is reached from inside it, so every connection either makes goes through the proxy: a
 * host no usable server declared is refused there and logged, like any sandbox request. The project's blocks still
 * win (they are the proxy's block list), and with the project's network off there is no proxy to open.
 *
 * Read on the system handle (a sandbox's ensure has no person's handle); ./store.ts names the project and its
 * organisation in every query.
 */
import type { AppServices } from '../../core/module.ts';
import type { OpenProject } from '../code/workspace.ts';
import { mcpServersDb } from './repo.ts';
import { hostsOf, type McpMutant } from './rules.ts';
import { usableEntries } from './store.ts';

const mutants = new WeakMap<AppServices, McpMutant>();

/** Proofs only: run the contribution with one broken rule (null: the real one). */
export function setMcpEgressMutant(services: AppServices, mutant: McpMutant | null): void {
  if (mutant === null) mutants.delete(services);
  else mutants.set(services, mutant);
}

async function present(services: AppServices): Promise<boolean> {
  try {
    await mcpServersDb(services.db).selectFrom('code_mcp_project_servers').select('server_id').limit(1).execute();
    return true;
  } catch {
    return false;
  }
}

/** The hosts the project's sandbox proxy opens for its MCP servers. */
export async function mcpEgressHosts(
  services: AppServices,
  project: Pick<OpenProject, 'id' | 'place'>,
): Promise<readonly string[]> {
  if (!(await present(services))) return [];
  const mutant = mutants.get(services);
  if (mutant === 'all-registry-hosts') {
    // MUTANT: every entry the project's organisation and its owner could see, enabled or not.
    const rows = await mcpServersDb(services.db).selectFrom('code_mcp_servers').select('hosts').execute();
    return hostsOf(rows);
  }
  return hostsOf(await usableEntries(services.db, project, mutant));
}
