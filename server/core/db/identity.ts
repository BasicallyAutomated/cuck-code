/**
 * The identity tables every module may join (L.11): `users` and `orgs`, created by the local identity's migration
 * (server/features/auth/local-migrations/0001_local_identity.sql) with ONE row each, the person of this machine
 * (LOCAL_USER_ID) and their hidden organisation (LOCAL_ORG_ID). The server's auth and orgs modules, which created
 * these tables with more columns and kept members, roles and invites beside them, are archived on
 * `archive/server-mode` (ARCHIVE.md); a module reads names and settings here and nothing of a membership.
 */
import type { Generated, Kysely } from 'kysely';
import type { CoreTables } from './database.ts';

/**
 * `orgs.settings`: what the archived admin module edited (default role, allowed domains, sharing, agent delegation).
 * The one hidden organisation keeps the column's default and nothing reads it (L.12).
 */
export type OrgSettingsRow = Readonly<Record<string, unknown>>;

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- a type: $extendTables<T> needs T to be a Record
export type IdentityTables = {
  users: {
    id: Generated<string>;
    email: string;
    email_normalized: string;
    display_name: string;
    email_verified_at: Date | null;
    avatar_url: string | null;
    onboarding_completed_at: Date | null;
    created_at: Generated<Date>;
    updated_at: Generated<Date>;
  };
  orgs: {
    id: Generated<string>;
    name: string;
    avatar_url: string | null;
    personal: Generated<boolean>;
    settings: Generated<OrgSettingsRow>;
    member_count: Generated<number>;
    created_at: Generated<Date>;
  };
};

export type IdentityDb = Kysely<CoreTables & IdentityTables>;

export const identityDb = (db: Kysely<CoreTables>): IdentityDb => db.$extendTables<IdentityTables>();
