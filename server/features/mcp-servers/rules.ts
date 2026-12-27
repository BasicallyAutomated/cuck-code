/**
 * The decisions of MCP servers (A5.3), pure: who may write a registry entry at which level, which entries an
 * organisation's allowlist may name, and whether a project may use an entry. ./service.ts, the session resolver
 * (./access.ts) and the egress contribution (./egress.ts) all ask these, so the screen, the session and the proxy
 * cannot disagree.
 *
 *   write hub        `server.manage`
 *   write org        `org.manage`, in the CURRENT organisation, for that organisation's entries only
 *   write personal   its owner
 *   allowlist        an organisation's managers; it names hub entries and the organisation's own, never a person's
 *                    or another organisation's
 *   use in a project an organisation project: an entry on ITS organisation's allowlist (hub or that organisation's);
 *                    a personal project: a hub entry or its owner's own; a server project: a hub entry
 *
 * `McpMutant` is how the proofs plant one broken rule at a time and show that its check catches it.
 */
import type { McpServerBlockedReason, McpServerLevel } from '../../../src/api/contract/index.ts';
import type { ProjectPlace } from '../storage/root.ts';

/** One broken rule a proof plants (never set in production). */
export type McpMutant =
  /** the allowlist is not consulted: any enabled hub or organisation entry is offered */
  | 'ignore-allowlist'
  /** an organisation entry is not held to the project's organisation */
  | 'no-org-fence'
  /** the proxy opens every visible registry entry's hosts, not only the enabled servers' */
  | 'all-registry-hosts'
  /** the project's `.mcp.json` servers are treated as enabled */
  | 'connect-mcp-json';

/** What the rules read of an entry. */
export interface EntryFacts {
  readonly id: string;
  readonly level: McpServerLevel;
  readonly org_id: string | null;
  readonly owner_id: string | null;
}

export interface WriteRights {
  readonly userId: string;
  /** The current organisation (null: none selected). */
  readonly orgId: string | null;
  readonly serverManage: boolean;
  readonly orgManage: boolean;
}

/** Whether `rights` may add an entry at `level`. */
export function mayWriteLevel(rights: WriteRights, level: McpServerLevel): boolean {
  switch (level) {
    case 'hub':
      return rights.serverManage;
    case 'org':
      return rights.orgId !== null && rights.orgManage;
    case 'personal':
      return true;
  }
}

/** Whether `rights` may change or delete `entry`. */
export function mayChange(rights: WriteRights, entry: EntryFacts): boolean {
  switch (entry.level) {
    case 'hub':
      return rights.serverManage;
    case 'org':
      return rights.orgManage && rights.orgId !== null && entry.org_id === rights.orgId;
    case 'personal':
      return entry.owner_id === rights.userId;
  }
}

/** Whether organisation `orgId`'s allowlist may name `entry`. */
export function allowlistMayName(entry: EntryFacts, orgId: string): boolean {
  return entry.level === 'hub' || (entry.level === 'org' && entry.org_id === orgId);
}

export interface UseContext {
  readonly place: ProjectPlace;
  /** The ids on the project's organisation's allowlist (empty for a project outside an organisation). */
  readonly allowlist: ReadonlySet<string>;
}

/** Why a project may not use `entry`, or null when it may. */
export function blockedFor(entry: EntryFacts, context: UseContext, mutant?: McpMutant): McpServerBlockedReason | null {
  const { place } = context;
  switch (place.scope) {
    case 'org': {
      if (entry.level === 'personal') return 'not-this-level';
      if (entry.level === 'org' && entry.org_id !== place.orgId && mutant !== 'no-org-fence') return 'not-this-level';
      if (mutant === 'ignore-allowlist') return null;
      return context.allowlist.has(entry.id) ? null : 'not-allowlisted';
    }
    case 'personal':
      if (entry.level === 'hub') return null;
      return entry.level === 'personal' && entry.owner_id !== null && entry.owner_id === place.ownerId
        ? null
        : 'not-this-level';
    case 'server':
      return entry.level === 'hub' ? null : 'not-this-level';
  }
}

/** The proxy's host list for a project: the declared hosts of the servers it may use, de-duplicated. */
export function hostsOf(entries: readonly { readonly hosts: readonly string[] }[]): readonly string[] {
  return [...new Set(entries.flatMap((entry) => entry.hosts))];
}
