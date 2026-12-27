/**
 * People for a test database (accounts phase 2): a person's row, their organisations with a fixed role in each, and
 * optionally a `server_admins` row or a disabled mark, written with plain SQL (as server/core/auth/person.test.ts
 * does) so a test can prove what a second person, admin or not, may do.
 */
import { randomUUID } from 'node:crypto';
import { sql, type Kysely } from 'kysely';
import type { BuiltInRoleId } from '../../src/api/contract/index.ts';
import { principalFor } from '../core/auth/person.ts';
import type { Principal } from '../core/auth/principal.ts';
import type { CoreTables } from '../core/db/database.ts';
import { ACCOUNT_HEADER, forwardedPerson } from '../core/http/client-ip.ts';

export interface TestPerson {
  readonly name?: string;
  /** The organisations they belong to, each with its role (none: no organisation at all). */
  readonly orgs?: readonly { readonly orgId: string; readonly role: BuiltInRoleId }[];
  /** One of this app's admins (a `server_admins` row). */
  readonly admin?: boolean;
  /** Disabled at this time. */
  readonly disabledAt?: Date;
}

/** A new organisation; its id. */
export async function addOrg(db: Kysely<CoreTables>, name: string, personal = false): Promise<string> {
  const id = randomUUID();
  await sql`insert into orgs (id, name, personal) values (${id}, ${name}, ${personal ? 1 : 0})`.execute(db);
  return id;
}

/** A new person with `person`'s memberships, admin row and disabled mark; their id. */
export async function addPerson(db: Kysely<CoreTables>, person: TestPerson = {}): Promise<string> {
  const id = randomUUID();
  const name = person.name ?? 'Second person';
  const email = `${id}@example.com`;
  await sql`insert into users (id, email, email_normalized, display_name)
    values (${id}, ${email}, ${email}, ${name})`.execute(db);
  for (const { orgId, role } of person.orgs ?? []) {
    await sql`insert into org_members (org_id, user_id, role_id) values (${orgId}, ${id}, ${role})`.execute(db);
  }
  if (person.admin === true) await sql`insert into server_admins (user_id) values (${id})`.execute(db);
  if (person.disabledAt !== undefined) await disablePerson(db, id, person.disabledAt);
  return id;
}

/** Marks the person disabled (they keep their rows and can no longer act). */
export async function disablePerson(db: Kysely<CoreTables>, userId: string, at: Date): Promise<void> {
  await sql`update users set disabled_at = ${at.toISOString()} where id = ${userId}`.execute(db);
}

/** The person's principal as a request in `orgId` would carry it (throws for an unknown or disabled person). */
export async function personPrincipal(
  db: Kysely<CoreTables>,
  userId: string,
  now: Date,
  orgId: string | null = null,
): Promise<Principal> {
  const principal = await principalFor(db, userId, now, { orgId });
  if (principal === null) throw new Error(`no principal for ${userId}`);
  return principal;
}

/**
 * The headers of a request as `userId` in the organisation `account` (left out: their personal one), in the harness's
 * type: what this process's LAN forwarder adds for the person signed in there (core/lan/gateway.ts).
 */
export function personHeaders(userId: string, account?: string): Record<string, string> {
  const headers: Record<string, string> = {};
  for (const [name, value] of Object.entries(forwardedPerson(userId))) {
    if (typeof value === 'string') headers[name] = value;
  }
  if (account !== undefined) headers[ACCOUNT_HEADER] = account;
  return headers;
}
