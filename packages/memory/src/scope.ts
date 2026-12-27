/**
 * The app's own visibility (A1b.2): project, organization and personal scopes (docs/design/DESIGN.md § Who sees a
 * memory, minus AutoHUB's categories and permission keys, which are C1b's). The port compiles a caller to a
 * `ScopeFilter`, plain data that every store interprets in its own query language: a predicate in memory, a WHERE
 * clause in SQLite and the old hosted database. Storage applies it BEFORE ranking, so a hidden memory never reaches a model, a score
 * or a count.
 */
import type { MemoryCaller, VisibilityFilter, VisibilityPort } from './ports.ts';
import type { Anchor, Memory } from './types.ts';
import { anchorKey } from './text.ts';

/** What a host knows about a caller's reach: the host's own context behind `MemoryCaller.host`. */
export interface ScopeContext {
  /** The organization the caller works in (anchor kind `organization`). */
  readonly organizationId: string | null;
  /** The projects the caller is a member of (anchor kind `project`). */
  readonly projectIds: readonly string[];
  /** The machines the caller can reach (anchor kind `machine`): their notes are the caller's to read and write. */
  readonly machineIds: readonly string[];
  /** Admins see every memory of their organization, review queue and history included. */
  readonly admin: boolean;
}

export interface ScopeFilter {
  readonly personId: string | null;
  readonly admin: boolean;
  /** Anchors whose published memories the caller reads (the person's own anchor included). */
  readonly anchors: readonly Anchor[];
}

export function scopeContextOf(caller: MemoryCaller): ScopeContext {
  const host = caller.host as Partial<ScopeContext> | null;
  return {
    organizationId: host?.organizationId ?? null,
    projectIds: host?.projectIds ?? [],
    machineIds: host?.machineIds ?? [],
    admin: host?.admin ?? false,
  };
}

export function compileScope(caller: MemoryCaller): ScopeFilter {
  const context = scopeContextOf(caller);
  const anchors: Anchor[] = [];
  if (caller.personId !== null) anchors.push({ kind: 'person', id: caller.personId });
  if (context.organizationId !== null) anchors.push({ kind: 'organization', id: context.organizationId });
  for (const id of context.projectIds) anchors.push({ kind: 'project', id });
  for (const id of context.machineIds) anchors.push({ kind: 'machine', id });
  return { personId: caller.personId, admin: context.admin, anchors };
}

export function asVisibilityFilter(scope: ScopeFilter): VisibilityFilter {
  return { brand: 'memory-visibility-filter', host: scope };
}

export function scopeOf(filter: VisibilityFilter): ScopeFilter {
  const host = filter.host as ScopeFilter | null;
  if (host === null || typeof host !== 'object' || !Array.isArray(host.anchors)) {
    throw new Error('memory: a visibility filter this store cannot read');
  }
  return host;
}

/**
 * The rule, written once as a predicate. SQL stores must agree with it (the conformance suite runs the same cases
 * against every store):
 *  - the anchor must be reachable by the caller (admins reach every anchor);
 *  - `published` is visible to whoever reaches the anchor, except a `person` anchor, which only its person (and an
 *    admin) reaches;
 *  - `review` is visible to the person it came from and to admins;
 *  - `superseded` and `forgotten` (history) are visible to admins and to the person they came from.
 */
export function memoryVisible(scope: ScopeFilter, memory: Memory): boolean {
  if (scope.admin) return true;
  const own = scope.personId !== null && memory.provenance.personId === scope.personId;
  if (memory.status === 'review' || memory.status === 'superseded' || memory.status === 'forgotten') return own;
  if (memory.anchor.kind === 'person') return scope.personId !== null && memory.anchor.id === scope.personId;
  const reach = new Set(scope.anchors.map(anchorKey));
  return reach.has(anchorKey(memory.anchor));
}

export function anchorWritable(scope: ScopeFilter, anchor: Anchor): boolean {
  if (anchor.kind === 'person') return scope.admin || (scope.personId !== null && anchor.id === scope.personId);
  if (scope.admin) return true;
  return scope.anchors.some((a) => a.kind === anchor.kind && a.id === anchor.id);
}

export const scopeVisibility: VisibilityPort = {
  filterFor(caller) {
    return Promise.resolve(asVisibilityFilter(compileScope(caller)));
  },
  canSee(caller, memory) {
    return Promise.resolve(memoryVisible(compileScope(caller), memory));
  },
  canWrite(caller, anchor) {
    if (caller.impersonating) return Promise.resolve(false);
    return Promise.resolve(anchorWritable(compileScope(caller), anchor));
  },
};
