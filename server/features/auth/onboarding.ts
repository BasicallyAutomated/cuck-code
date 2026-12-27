/**
 * First-run onboarding (accounts plan, phase 1). A fresh install has the one person of this machine (LOCAL_USER_ID)
 * with no password. Onboarding gives that person a display name, an email and a password, makes them the app's
 * admin (`server_admins`, migration 0002) and stamps `onboarding_completed_at`. It runs once: a second attempt is a
 * conflict. The password is kept only as its argon2id hash (core/auth/password.ts).
 *
 * Any door may onboard (2026-12-01, as Open WebUI does): the desktop window, the LAN page and the AutoHUB
 * hosted page all reach the engine with its launch token, and each already has its own guard (the LAN page's
 * password, the hub admitting only the link's owner), so whoever reaches this could already act as the one person.
 * The first to finish becomes the admin.
 *
 * The admin is the same fixed person, so every row already owned by LOCAL_USER_ID stays owned by the admin: no data
 * moves when onboarding runs.
 */
import type { Kysely } from 'kysely';
import type { CompleteOnboardingRequest, GetOnboardingResult } from '../../../src/api/contract/index.ts';
import type { CoreTables } from '../../core/db/database.ts';
import { hashPassword } from '../../core/auth/password.ts';
import { LOCAL_USER_ID } from '../../core/auth/principal.ts';
import { conflict } from '../../core/errors.ts';

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- a type: $extendTables<T> needs a Record
export type OnboardingTables = {
  users: {
    id: string;
    email: string;
    email_normalized: string;
    display_name: string;
    password_hash: string | null;
    onboarding_completed_at: Date | null;
    updated_at: Date;
  };
  server_admins: { user_id: string; granted_by: string | null; created_at: Date };
};

type Db = Kysely<CoreTables>;

/** Whether this machine still needs its admin account. */
export async function onboardingState(db: Db): Promise<GetOnboardingResult> {
  const row = await db
    .$extendTables<OnboardingTables>()
    .selectFrom('users')
    .select('onboarding_completed_at')
    .where('id', '=', LOCAL_USER_ID)
    .executeTakeFirstOrThrow();
  return { required: row.onboarding_completed_at === null };
}

/**
 * Makes the one person the admin with these details. The admin row goes in first (a no-op when it is there), then the
 * user row is updated only while onboarding is still open: of two requests racing, one answers, the other conflicts.
 */
export async function completeOnboarding(db: Db, now: Date, input: CompleteOnboardingRequest): Promise<void> {
  const displayName = input.displayName.trim();
  const email = input.email.trim();
  const passwordHash = await hashPassword(input.password);
  const tables = db.$extendTables<OnboardingTables>();
  await tables
    .insertInto('server_admins')
    .values({ user_id: LOCAL_USER_ID, granted_by: LOCAL_USER_ID, created_at: now })
    .onConflict((conflictBuilder) => conflictBuilder.column('user_id').doNothing())
    .execute();
  const result = await tables
    .updateTable('users')
    .set({
      display_name: displayName,
      email,
      email_normalized: email.toLowerCase(),
      password_hash: passwordHash,
      onboarding_completed_at: now,
      updated_at: now,
    })
    .where('id', '=', LOCAL_USER_ID)
    .where('onboarding_completed_at', 'is', null)
    .executeTakeFirst();
  if (Number(result.numUpdatedRows) === 0) throw conflict('This machine already has an admin account.');
}
