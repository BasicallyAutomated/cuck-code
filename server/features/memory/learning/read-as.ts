/**
 * The one door through which the memory jobs read a conversation: as its person, in their row-level-security
 * transaction (core/db/tenancy.ts), so a job reads exactly what that person could read in a request, never more.
 * Kept in its own file so the verifier can swap it for a reader that ignores visibility (a mutant it must catch).
 */
import type { Transaction } from 'kysely';
import type { CoreTables } from '../../../core/db/database.ts';
import { withTenant } from '../../../core/db/tenancy.ts';
import type { AppServices } from '../../../core/module.ts';

export function readAs<R>(
  services: AppServices,
  scope: { readonly userId: string; readonly orgId: string },
  fn: (db: Transaction<CoreTables>) => Promise<R>,
): Promise<R> {
  return withTenant(services.db, scope, fn);
}
