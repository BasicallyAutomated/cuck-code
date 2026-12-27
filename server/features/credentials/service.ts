/**
 * THE credentials store: the only reader and writer of `credentials` and `credential_uses`. A value comes in once
 * (create, replace) and is sealed (./sealing.ts); it comes out in exactly one place, `openForUse`, which the broker
 * (./broker.ts) calls for one tool call. Every other answer is a name, its rules, a mask and a fingerprint.
 *
 * A credential is its person's own (`user_id`): every query names the person; another person's id answers not found.
 */
import { randomUUID } from 'node:crypto';
import type { Kysely, Selectable } from 'kysely';
import {
  CREDENTIAL_HOST_PATTERN,
  CREDENTIAL_NAME_PATTERN,
  type CreateCredentialRequest,
  type Credential,
  type CredentialRules,
  type CredentialTool,
  type CredentialType,
  type CredentialUseEntry,
  type CredentialUseList,
  type LinkHubCredentialRequest,
  type ReplaceCredentialValueRequest,
  type UpdateCredentialRequest,
} from '../../../src/api/contract/index.ts';
import type { CoreTables } from '../../core/db/database.ts';
import { conflict, notFound, validation } from '../../core/errors.ts';
import type { AppServices } from '../../core/module.ts';
import { moduleRuns } from '../../core/running-modules.ts';
import { HELD_SECRETS } from '../../core/secrets/index.ts';
import {
  envNamesOf,
  fieldViews,
  placeholdersOf,
  registerValues,
  specsOf,
  valuesProblem,
  type FieldValues,
} from './fields.ts';
import { credentialsDb, type CredentialTables } from './repo.ts';
import { fingerprintOf, openValues, sealValues } from './sealing.ts';

/**
 * A stored credential. Every row read here says `hub_link_id` (migration 0003); a row made in code before it names
 * none (a hub credential then is the primary link's, ./hub.ts).
 */
export type CredentialRow = Omit<Selectable<CredentialTables['credentials']>, 'hub_link_id'> & {
  readonly hub_link_id?: string | null;
};

export interface StoreEnv {
  readonly db: Kysely<CoreTables>;
  readonly services: AppServices;
}

/** Bumped on every write: the broker's scrub cache is keyed by it. */
const revisions = new WeakMap<AppServices, number>();
export const storeRevision = (services: AppServices): number => revisions.get(services) ?? 0;
const bump = (services: AppServices): void => {
  revisions.set(services, storeRevision(services) + 1);
};

function checkRules(rules: CredentialRules): CredentialRules {
  const tools = [...new Set(rules.tools)];
  const hosts = [...new Set(rules.hosts.map((host) => host.toLowerCase()))];
  for (const host of hosts) if (!CREDENTIAL_HOST_PATTERN.test(host)) throw validation(`${host} is not a host name.`);
  if (tools.includes('http') && hosts.length === 0)
    throw validation('A credential HTTP requests may use names the hosts it may be sent to.');
  return {
    projectIds: rules.projectIds === null ? null : [...new Set(rules.projectIds)],
    tools,
    hosts,
    trusted: rules.trusted,
    fillAnywhere: rules.fillAnywhere,
  };
}

function checkName(name: string): string {
  if (!CREDENTIAL_NAME_PATTERN.test(name))
    throw validation('A credential name is upper-case letters, digits and _ (2 to 64), not starting with CC_.');
  return name;
}

export function toView(row: CredentialRow): Credential {
  const present = row.fields.filter((field) => field.present).map((field) => field.key);
  return {
    id: row.id,
    name: row.name,
    type: row.type,
    description: row.description,
    source: row.source,
    hubCredentialId: row.hub_credential_id,
    fields: row.fields,
    fingerprint: row.fingerprint,
    rules: {
      projectIds: row.project_ids,
      tools: row.tools,
      hosts: row.hosts,
      trusted: row.trusted,
      fillAnywhere: row.fill_anywhere,
    },
    env: envNamesOf(row.type, row.name, present),
    placeholders: placeholdersOf(row.type, row.name, present),
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
    lastUsedAt: row.last_used_at?.toISOString() ?? null,
  };
}

/** Every credential of `userId`, by name. */
export async function rowsOf(env: StoreEnv, userId: string): Promise<readonly CredentialRow[]> {
  return credentialsDb(env.db)
    .selectFrom('credentials')
    .selectAll()
    .where('user_id', '=', userId)
    .orderBy('name')
    .execute();
}

async function rowOf(env: StoreEnv, userId: string, id: string): Promise<CredentialRow> {
  const row = await credentialsDb(env.db)
    .selectFrom('credentials')
    .selectAll()
    .where('user_id', '=', userId)
    .where('id', '=', id)
    .executeTakeFirst();
  if (row === undefined) throw notFound('The credential');
  return row;
}

async function nameFree(env: StoreEnv, userId: string, name: string): Promise<void> {
  const taken = await credentialsDb(env.db)
    .selectFrom('credentials')
    .select('id')
    .where('user_id', '=', userId)
    .where('name', '=', name)
    .executeTakeFirst();
  if (taken !== undefined) throw conflict(`You already have a credential named ${name}.`);
}

const json = (value: unknown): string => JSON.stringify(value);

export async function create(env: StoreEnv, userId: string, body: CreateCredentialRequest): Promise<Credential> {
  const name = checkName(body.name);
  const problem = valuesProblem(body.type, body.fields);
  if (problem !== null) throw validation(problem);
  const rules = checkRules(body.rules);
  await nameFree(env, userId, name);
  const id = randomUUID();
  const now = env.services.now();
  registerValues(HELD_SECRETS, body.type, name, body.fields);
  await credentialsDb(env.db)
    .insertInto('credentials')
    .values({
      id,
      user_id: userId,
      name,
      type: body.type,
      description: body.description ?? '',
      source: 'app',
      hub_credential_id: null,
      sealed: sealValues(env.services, id, body.fields),
      fields: json(fieldViews(body.type, body.fields)),
      fingerprint: fingerprintOf(env.services, body.fields),
      project_ids: json(rules.projectIds),
      tools: json(rules.tools),
      hosts: json(rules.hosts),
      trusted: rules.trusted,
      fill_anywhere: rules.fillAnywhere,
      created_at: now,
      updated_at: now,
      last_used_at: null,
    })
    .execute();
  bump(env.services);
  return toView(await rowOf(env, userId, id));
}

export async function update(
  env: StoreEnv,
  userId: string,
  id: string,
  body: UpdateCredentialRequest,
): Promise<Credential> {
  await rowOf(env, userId, id);
  const rules = body.rules === undefined ? undefined : checkRules(body.rules);
  await credentialsDb(env.db)
    .updateTable('credentials')
    .set({
      ...(body.description === undefined ? {} : { description: body.description }),
      ...(rules === undefined
        ? {}
        : {
            project_ids: json(rules.projectIds),
            tools: json(rules.tools),
            hosts: json(rules.hosts),
            trusted: rules.trusted,
            fill_anywhere: rules.fillAnywhere,
          }),
      updated_at: env.services.now(),
    })
    .where('user_id', '=', userId)
    .where('id', '=', id)
    .execute();
  bump(env.services);
  return toView(await rowOf(env, userId, id));
}

export async function replaceValue(
  env: StoreEnv,
  userId: string,
  id: string,
  body: ReplaceCredentialValueRequest,
): Promise<Credential> {
  const row = await rowOf(env, userId, id);
  if (row.source === 'hub') throw validation('A credential kept in AutoHUB is changed there.');
  const problem = valuesProblem(row.type, body.fields);
  if (problem !== null) throw validation(problem);
  registerValues(HELD_SECRETS, row.type, row.name, body.fields);
  await credentialsDb(env.db)
    .updateTable('credentials')
    .set({
      sealed: sealValues(env.services, id, body.fields),
      fields: json(fieldViews(row.type, body.fields)),
      fingerprint: fingerprintOf(env.services, body.fields),
      updated_at: env.services.now(),
    })
    .where('user_id', '=', userId)
    .where('id', '=', id)
    .execute();
  bump(env.services);
  return toView(await rowOf(env, userId, id));
}

export async function remove(env: StoreEnv, userId: string, id: string): Promise<null> {
  await rowOf(env, userId, id);
  await credentialsDb(env.db).deleteFrom('credentials').where('user_id', '=', userId).where('id', '=', id).execute();
  bump(env.services);
  return null;
}

/**
 * Links a credential a hub offers (its name, type and mask as the hub answered them; no value is kept here), under the
 * link of the hub that offers it (`body.linkId`: its value is asked of that hub only).
 */
export async function linkHub(
  env: StoreEnv,
  userId: string,
  body: LinkHubCredentialRequest & { readonly linkId: string },
  offer: {
    readonly name: string;
    readonly type: CredentialType;
    readonly description: string;
    readonly mask: string | null;
  },
): Promise<Credential> {
  const name = checkName(body.name ?? offer.name);
  const rules = checkRules(body.rules);
  await nameFree(env, userId, name);
  const id = randomUUID();
  const now = env.services.now();
  await credentialsDb(env.db)
    .insertInto('credentials')
    .values({
      id,
      user_id: userId,
      name,
      type: offer.type,
      description: offer.description.slice(0, 300),
      source: 'hub',
      hub_credential_id: body.hubCredentialId,
      hub_link_id: body.linkId,
      sealed: null,
      // The hub names no value: each field of the type is shown present (an env set's variables are unknown until used).
      fields: json(
        offer.type === 'env_set'
          ? []
          : specsOf(offer.type, []).map((spec, index) => ({
              key: spec.key,
              secret: spec.secret,
              present: spec.required,
              shown: index === 0 ? offer.mask : null,
            })),
      ),
      fingerprint: null,
      project_ids: json(rules.projectIds),
      tools: json(rules.tools),
      hosts: json(rules.hosts),
      trusted: rules.trusted,
      fill_anywhere: rules.fillAnywhere,
      created_at: now,
      updated_at: now,
      last_used_at: null,
    })
    .execute();
  bump(env.services);
  return toView(await rowOf(env, userId, id));
}

/**
 * A link was unpaired (../app-link/runner.ts › forgetLinkHere): the credentials linked from its hub can no longer be
 * used. Their link becomes a mark no link id can be (`unpaired:<id>`), so a later pairing that gets the same id back
 * ('link') never asks its own hub for them; the rows (and their use history) stay, for the person to see and delete.
 * Nothing is done while this module does not run (its table is not there).
 */
export async function forgetHubLink(services: AppServices, linkId: string): Promise<void> {
  if (!moduleRuns(services, 'credentials')) return;
  await credentialsDb(services.db)
    .updateTable('credentials')
    .set({ hub_link_id: `unpaired:${linkId}`.slice(0, 64) })
    .where('source', '=', 'hub')
    .where('hub_link_id', '=', linkId)
    .execute();
  bump(services);
}

/** A stored credential's values (null: it cannot be opened). Only the broker calls this, for one tool call. */
export function openStored(services: AppServices, row: CredentialRow): FieldValues | null {
  if (row.sealed === null) return null;
  const values = openValues(services, row.id, row.sealed);
  if (values !== null) registerValues(HELD_SECRETS, row.type, row.name, values);
  return values;
}

export interface UseRecord {
  readonly credentialId: string;
  readonly userId: string;
  readonly sessionId: string | null;
  readonly projectId: string | null;
  readonly tool: CredentialTool;
  readonly host: string | null;
  readonly outcome: CredentialUseEntry['outcome'];
  readonly detail: string;
}

/** Audits one use (or refused use). Never a value: `detail` is the command's first words or the request line. */
export async function recordUse(env: StoreEnv, use: UseRecord): Promise<void> {
  const now = env.services.now();
  await credentialsDb(env.db)
    .insertInto('credential_uses')
    .values({
      credential_id: use.credentialId,
      user_id: use.userId,
      session_id: use.sessionId,
      project_id: use.projectId,
      tool: use.tool,
      host: use.host,
      outcome: use.outcome,
      detail: HELD_SECRETS.scrub(use.detail).slice(0, 500),
      at: now,
    })
    .execute();
  if (use.outcome === 'used') {
    await credentialsDb(env.db)
      .updateTable('credentials')
      .set({ last_used_at: now })
      .where('id', '=', use.credentialId)
      .execute();
  }
}

export async function uses(env: StoreEnv, userId: string, id: string): Promise<CredentialUseList> {
  await rowOf(env, userId, id);
  const rows = await credentialsDb(env.db)
    .selectFrom('credential_uses')
    .selectAll()
    .where('credential_id', '=', id)
    .where('user_id', '=', userId)
    .orderBy('at', 'desc')
    .limit(200)
    .execute();
  return {
    items: rows.map((row) => ({
      id: row.id,
      at: row.at.toISOString(),
      tool: row.tool,
      host: row.host,
      sessionId: row.session_id,
      projectId: row.project_id,
      outcome: row.outcome,
      detail: row.detail,
    })),
  };
}
