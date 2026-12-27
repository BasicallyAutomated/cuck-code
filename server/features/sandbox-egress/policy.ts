/**
 * A project's network setting as the runner's egress policy (A4b.3; runner/src/egress/policy.ts). `off` is no
 * policy at all: the sandbox is made with NetworkMode none and has nothing to send a request through. Canaries
 * (A3.19) come from their own contributors; none yet.
 *
 * The blocks (A4b.4; server/features/governance): a domain, git-remote or registry host blocked for the project or
 * its organisation joins the proxy's block list (the host and every name below it), and a block on every registry
 * turns the registries off. A block always wins over the project's own allow list, at the proxy itself.
 */
import type { CodeProjectSettings } from '../../../src/api/contract/index.ts';
import { MAX_PATTERNS, type EgressPolicyInput } from '../../../runner/src/egress/policy.ts';
import type { AppServices } from '../../core/module.ts';
import type { OpenProject } from '../code/workspace.ts';
import { proxyBlocks } from '../governance/rules.ts';
import { loadBlocks } from '../governance/store.ts';
import { mcpEgressHosts } from '../mcp-servers/egress.ts';
import { trailPresent } from './store.ts';

/** What the blocks add to a sandbox's policy (none: the project's settings alone). */
export interface GovernedEgress {
  readonly hosts: readonly string[];
  readonly registriesOff: boolean;
}

export function egressPolicyFor(
  settings: Pick<CodeProjectSettings, 'network' | 'networkAllow' | 'networkBlock'>,
  canaries: readonly string[] = [],
  governed: GovernedEgress = { hosts: [], registriesOff: false },
): EgressPolicyInput | undefined {
  if (settings.network === 'off') return undefined;
  const block = [...new Set([...settings.networkBlock, ...governed.hosts])].slice(0, MAX_PATTERNS);
  return {
    registries: settings.network === 'registries' && !governed.registriesOff,
    allow: settings.networkAllow,
    block,
    routes: [],
    canaries,
  };
}

/** The blocks that reach a project's proxy, read on the system handle (a sandbox's ensure has no person's handle). */
export async function governedEgressOf(
  services: AppServices,
  project: Pick<OpenProject, 'id' | 'place'>,
): Promise<GovernedEgress> {
  // System scope, on purpose: the ensure that asks runs for whoever opened the project, and every block of its
  // organisation and of the project applies whoever that is.
  if (!(await trailPresent(services.db))) return { hosts: [], registriesOff: false };
  const blocks = await loadBlocks(services.db, {
    orgId: project.place.scope === 'org' ? project.place.orgId : null,
    projectId: project.id,
  });
  return proxyBlocks(blocks);
}

/** The project's whole egress policy: its settings cut by its blocks. */
export async function projectEgressPolicy(
  services: AppServices,
  project: Pick<OpenProject, 'id' | 'place' | 'settings'>,
  canaries: readonly string[] = [],
): Promise<EgressPolicyInput | undefined> {
  if (project.settings.network === 'off') return undefined;
  // The hosts the project's usable MCP servers declare (A5.3) join its own allow list; a block still wins.
  const mcp = await mcpEgressHosts(services, project);
  const allow = [...new Set([...project.settings.networkAllow, ...mcp])].slice(0, MAX_PATTERNS);
  const settings = { ...project.settings, networkAllow: allow };
  return egressPolicyFor(settings, canaries, await governedEgressOf(services, project));
}
