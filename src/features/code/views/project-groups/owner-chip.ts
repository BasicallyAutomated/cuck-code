/**
 * The quiet chip on a project's card that says whose it is (accounts phase 3c; 2026-12-04), from the owner the
 * list names (CodeProject.owner) and who is looking:
 *
 *   in the person's own view   "Personal" (theirs, or their personal organisation's: every project from before
 *                              accounts), the organisation's name (the one the device acts in), "Shared with you" (a
 *                              project someone else shared with them: another person's, another organisation's, or a
 *                              server-wide one for someone who is not an admin), "Server" (a server-wide one, admins);
 *   in Everyone's projects     the owner's name (a person or an organisation), or "Server".
 *
 * Pure (tests call it), no copy: the card words it. Nothing while what it needs is unknown (the person or their
 * organisations still loading, a server that names no owner): a wrong chip is worse than none.
 */
import type { CodeProject } from '../../../../api/contract/index.ts';

export type ProjectChip =
  | { readonly kind: 'personal' }
  | { readonly kind: 'shared' }
  | { readonly kind: 'server' }
  /** An owner by name: a person (Everyone's projects) or an organisation. */
  | { readonly kind: 'person' | 'organization'; readonly name: string };

/** Who is looking, as far as the chip needs it. */
export interface ChipViewer {
  /** The signed-in person; null while unknown. */
  readonly personId: string | null;
  /** Their personal organisation; null while unknown (or where there are no organisations). */
  readonly personalOrgId: string | null;
  /** The shared organisation the device acts in; null in the Personal view, or while unknown. */
  readonly currentOrgId: string | null;
  /** One of this app's admins (they list server-wide projects as their own). */
  readonly appAdmin: boolean;
}

/** The chip of `project` in the person's own view (`everyone` false) or an admin's Everyone's projects. */
export function projectChipOf(
  project: Pick<CodeProject, 'scope' | 'owner'>,
  viewer: ChipViewer,
  everyone = false,
): ProjectChip | null {
  const owner = project.owner;
  if (owner === undefined) return null;
  // A server-wide project names no owner: an admin's own, anyone else's only because it was shared with them.
  if (owner === null || project.scope === 'server') {
    return everyone || viewer.appAdmin ? { kind: 'server' } : { kind: 'shared' };
  }
  if (everyone) {
    if (owner.name === '') return null;
    return { kind: project.scope === 'personal' ? 'person' : 'organization', name: owner.name };
  }
  if (project.scope === 'personal') {
    if (viewer.personId === null) return null;
    return owner.id === viewer.personId ? { kind: 'personal' } : { kind: 'shared' };
  }
  if (owner.id === viewer.personalOrgId) return { kind: 'personal' };
  if (owner.id === viewer.currentOrgId) return owner.name === '' ? null : { kind: 'organization', name: owner.name };
  return viewer.personalOrgId === null ? null : { kind: 'shared' };
}
