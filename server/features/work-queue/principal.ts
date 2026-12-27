/**
 * Who a queued run runs AS: its person, in its organisation, with what they may do there NOW. Built afresh for every
 * run (never stored), so a person who lost the organisation, or a role that lost a permission, is re-checked at each
 * run instead of trusting what was true when the run was queued (§ Long-horizon: "run as the person, re-checked
 * each run"). System scope: it reads the person's own rows to rebuild the principal a request would have had
 * (../../core/auth/person.ts › `principalFor`, accounts phase 2b).
 */
import { principalFor } from '../../core/auth/person.ts';
import type { Principal } from '../../core/auth/principal.ts';
import type { AppServices } from '../../core/module.ts';
import type { RunOwner } from './repo.ts';

/** The run's person is gone, or no longer in the run's organisation: the run fails with this, never runs. */
export class OwnerGone extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'OwnerGone';
  }
}

/**
 * The run's person, in the run's organisation (their personal one when the run records none: a legacy import's
 * pipeline), as its own session (`queue:<run>`) and, like every unattended run, never passing a re-authentication
 * check. `OwnerGone` when the person is unknown or disabled, or no longer a member of the run's organisation.
 */
export async function principalForRun(services: AppServices, owner: RunOwner, runId: string): Promise<Principal> {
  const principal = await principalFor(services.db, owner.userId, services.now(), {
    orgId: owner.orgId,
    sessionId: `queue:${runId}`,
    reauthAt: new Date(0),
  });
  if (principal === null) throw new OwnerGone('the person this run is for is gone or disabled');
  if (owner.orgId !== null && principal.org?.id !== owner.orgId) {
    throw new OwnerGone('the person this run is for is no longer in its organisation');
  }
  return principal;
}
