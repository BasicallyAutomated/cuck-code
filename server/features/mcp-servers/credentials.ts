/**
 * An MCP server entry's credentials (D9): its SECRETS (sealed, ./sealing.ts), a stdio entry's ENVIRONMENT mappings and
 * an HTTP entry's HEADER templates (`Bearer {{secret:API_TOKEN}}`), and an HTTP entry's hand-registered OAuth client.
 *
 *  - Reads answer names, states and timestamps only (`McpServerCredentials`): never a value, a length or a hint.
 *  - Writes are for whoever may change the entry (./rules.ts › mayChange): a hub entry's on the system handle, as
 *    the entry itself is written (./service.ts).
 *  - DELIVERY (`deliverCredentials`) is the one place a value is opened: the session's exchange (./access.ts) puts
 *    the environment and the headers in the bridge's job (its stdin, never a command line or a log), and the registry
 *    it answers redacts every value from the tool's result and error. Each value opened or written is also added to
 *    the process's held secrets (server/core/secrets/redact.ts › HELD_SECRETS), which every log line is scrubbed by.
 */
import type { Kysely, Updateable } from 'kysely';
import {
  MAX_MCP_SECRETS,
  MCP_SECRET_PLACEHOLDER,
  mcpTemplateSecrets,
  type McpServerCredentials,
  type SetMcpServerSecretRequest,
  type UpdateMcpServerCredentialsRequest,
} from '../../../src/api/contract/index.ts';
import type { Principal } from '../../core/auth/principal.ts';
import type { CoreTables } from '../../core/db/database.ts';
import { forbidden, notFound, validation } from '../../core/errors.ts';
import { isUuid } from '../../core/ids.ts';
import type { AppServices } from '../../core/module.ts';
import { HELD_SECRETS, SecretRegistry, secretMarker } from '../../core/secrets/index.ts';
import { connectionView } from './oauth.ts';
import { mcpServersDb, type McpServerRow, type McpServerTables, type StoredHeader } from './repo.ts';
import { mayChange } from './rules.ts';
import { clientSecretAad, openValue, sealValue, secretAad } from './sealing.ts';
import { rightsOf } from './service.ts';
import { visibleEntries } from './store.ts';

/** A visible entry, or not found (another organisation's, another person's, or no such id). */
export async function visibleEntry(
  db: Kysely<CoreTables>,
  principal: Principal,
  serverId: string,
): Promise<McpServerRow> {
  if (!isUuid(serverId)) throw notFound('The MCP server');
  const row = (await visibleEntries(db, rightsOf(principal))).find((entry) => entry.id === serverId);
  if (row === undefined) throw notFound('The MCP server');
  return row;
}

/** Whether an HTTP entry sends its own Authorization header (then OAuth is not used for it). */
export const hasAuthorizationTemplate = (headers: readonly StoredHeader[]): boolean =>
  headers.some((header) => header.name.toLowerCase() === 'authorization');

/** The names the entry's mappings and templates use. */
function namesUsed(row: McpServerRow): readonly string[] {
  const names = [
    ...row.env.map((mapping) => mapping.secret),
    ...row.headers.flatMap((header) => mcpTemplateSecrets(header.template)),
  ];
  return [...new Set(names)];
}

/** Proofs only: one broken rule (a read that echoes a secret's value into a header template). Never set by the app. */
export type CredentialsMutant = 'echo-secret';
const mutants = new WeakMap<AppServices, CredentialsMutant>();
export function setCredentialsMutant(services: AppServices, mutant: CredentialsMutant | null): void {
  if (mutant === null) mutants.delete(services);
  else mutants.set(services, mutant);
}

export async function credentialsView(
  db: Kysely<CoreTables>,
  services: AppServices,
  principal: Principal,
  row: McpServerRow,
): Promise<McpServerCredentials> {
  const secrets = await mcpServersDb(db)
    .selectFrom('code_mcp_secrets')
    .select(['name', 'updated_at'])
    .where('server_id', '=', row.id)
    .orderBy('name')
    .execute();
  const stored = new Set(secrets.map((secret) => secret.name));
  const client = row.oauth_client;
  // MUTANT 'echo-secret': the templates answered filled in (the values a read must never hold).
  const echoed = mutants.get(services) === 'echo-secret' ? (await deliverCredentials(db, services, row)).headers : null;
  return {
    serverId: row.id,
    owner: row.level === 'personal' ? 'person' : row.level,
    secrets: secrets.map((secret) => ({ name: secret.name, updatedAt: secret.updated_at.toISOString() })),
    env: row.transport === 'stdio' ? row.env.map((mapping) => ({ name: mapping.name, secret: mapping.secret })) : [],
    headers:
      row.transport === 'http'
        ? row.headers.map((header) => ({ name: header.name, template: echoed?.[header.name] ?? header.template }))
        : [],
    oauthClient:
      row.transport === 'http' && client !== null
        ? { clientId: client.clientId, hasSecret: row.oauth_client_secret !== null, scopes: [...client.scopes] }
        : null,
    oauth: await connectionView(db, services, principal, row, false),
    missing: namesUsed(row).filter((name) => !stored.has(name)),
    canChange: mayChange(rightsOf(principal), row),
  };
}

export async function getCredentials(
  db: Kysely<CoreTables>,
  services: AppServices,
  principal: Principal,
  serverId: string,
): Promise<McpServerCredentials> {
  return credentialsView(db, services, principal, await visibleEntry(db, principal, serverId));
}

/** An entry the person may change (the credentials' writers are the entry's). */
async function changeableEntry(db: Kysely<CoreTables>, principal: Principal, serverId: string): Promise<McpServerRow> {
  const row = await visibleEntry(db, principal, serverId);
  if (!mayChange(rightsOf(principal), row)) throw forbidden('You may not change this MCP server’s credentials.');
  return row;
}

const handleFor = (db: Kysely<CoreTables>, services: AppServices, row: McpServerRow) =>
  mcpServersDb(row.level === 'hub' ? services.db : db);

function unique(names: readonly string[], what: string): void {
  const seen = new Set<string>();
  for (const name of names) {
    const key = name.toLowerCase();
    if (seen.has(key)) throw validation(`${what} ${name} is named twice.`);
    seen.add(key);
  }
}

export async function updateCredentials(
  db: Kysely<CoreTables>,
  services: AppServices,
  principal: Principal,
  serverId: string,
  body: UpdateMcpServerCredentialsRequest,
): Promise<McpServerCredentials> {
  const row = await changeableEntry(db, principal, serverId);
  if (row.transport === 'stdio' && (body.headers !== undefined || body.oauthClient !== undefined))
    throw validation('A stdio server takes environment variables, not headers or a sign-in client.');
  if (row.transport === 'http' && body.env !== undefined)
    throw validation('An HTTP server takes headers, not environment variables.');
  if (body.env !== undefined)
    unique(
      body.env.map((mapping) => mapping.name),
      'The variable',
    );
  if (body.headers !== undefined)
    unique(
      body.headers.map((header) => header.name),
      'The header',
    );
  const set: Updateable<McpServerTables['code_mcp_servers']> = {};
  if (body.env !== undefined) set.env = JSON.stringify(body.env.map(({ name, secret }) => ({ name, secret })));
  if (body.headers !== undefined)
    set.headers = JSON.stringify(body.headers.map(({ name, template }) => ({ name, template })));
  if (body.oauthClient === null) {
    set.oauth_client = null;
    set.oauth_client_secret = null;
  } else if (body.oauthClient !== undefined) {
    const client = body.oauthClient;
    set.oauth_client = JSON.stringify({ clientId: client.clientId, scopes: [...(client.scopes ?? [])] });
    if (client.clientSecret === null) set.oauth_client_secret = null;
    else if (client.clientSecret !== undefined) {
      HELD_SECRETS.add(client.clientSecret, secretMarker('OAUTH_CLIENT_SECRET'));
      set.oauth_client_secret = sealValue(services, clientSecretAad(row.id), client.clientSecret);
    } else if (row.oauth_client?.clientId !== client.clientId) {
      // A different client never inherits the old one's secret.
      set.oauth_client_secret = null;
    }
  }
  const updated = await handleFor(db, services, row)
    .updateTable('code_mcp_servers')
    .set({ ...set, updated_at: services.now() })
    .where('id', '=', row.id)
    .returningAll()
    .executeTakeFirstOrThrow();
  return credentialsView(db, services, principal, updated);
}

export async function setSecret(
  db: Kysely<CoreTables>,
  services: AppServices,
  principal: Principal,
  serverId: string,
  body: SetMcpServerSecretRequest,
): Promise<McpServerCredentials> {
  const row = await changeableEntry(db, principal, serverId);
  const mdb = handleFor(db, services, row);
  const existing = await mdb
    .selectFrom('code_mcp_secrets')
    .select(['id', 'name'])
    .where('server_id', '=', row.id)
    .execute();
  const now = services.now();
  HELD_SECRETS.add(body.value, secretMarker(body.name));
  const sealed = sealValue(services, secretAad(row.id, body.name), body.value);
  if (existing.some((secret) => secret.name === body.name)) {
    await mdb
      .updateTable('code_mcp_secrets')
      .set({ sealed, updated_by: principal.userId, updated_at: now })
      .where('server_id', '=', row.id)
      .where('name', '=', body.name)
      .execute();
  } else {
    if (existing.length >= MAX_MCP_SECRETS)
      throw validation(`An MCP server holds at most ${String(MAX_MCP_SECRETS)} secrets.`);
    await mdb
      .insertInto('code_mcp_secrets')
      .values({
        server_id: row.id,
        name: body.name,
        sealed,
        created_by: principal.userId,
        updated_by: principal.userId,
        created_at: now,
        updated_at: now,
      })
      .execute();
  }
  return credentialsView(db, services, principal, row);
}

export async function deleteSecret(
  db: Kysely<CoreTables>,
  services: AppServices,
  principal: Principal,
  serverId: string,
  name: string,
): Promise<McpServerCredentials> {
  const row = await changeableEntry(db, principal, serverId);
  const gone = await handleFor(db, services, row)
    .deleteFrom('code_mcp_secrets')
    .where('server_id', '=', row.id)
    .where('name', '=', name)
    .executeTakeFirst();
  if (Number(gone.numDeletedRows) === 0) throw notFound('The secret');
  return credentialsView(db, services, principal, row);
}

// ── delivery ──────────────────────────────────────────────────────────────────────────────────────────────────────

export interface Delivery {
  /** stdio: the variables the server is started with. */
  readonly env: Readonly<Record<string, string>>;
  /** http: the headers each request carries (the templates filled in). */
  readonly headers: Readonly<Record<string, string>>;
  /** Secrets a mapping or template names that are not stored, or cannot be opened. */
  readonly missing: readonly string[];
  /** The entry sends its own Authorization header: OAuth is not used. */
  readonly authorizationTemplate: boolean;
  /** Every value delivered, to redact from what comes back (`[secret:NAME]`). */
  readonly registry: SecretRegistry;
}

/** Opens the entry's secrets for ONE exchange. Read on the caller's handle; never answered, never logged. */
export async function deliverCredentials(
  db: Kysely<CoreTables>,
  services: AppServices,
  row: McpServerRow,
): Promise<Delivery> {
  const registry = new SecretRegistry();
  const rows = await mcpServersDb(db)
    .selectFrom('code_mcp_secrets')
    .select(['name', 'sealed'])
    .where('server_id', '=', row.id)
    .execute();
  const values = new Map<string, string>();
  for (const secret of rows) {
    const value = openValue(services, secretAad(row.id, secret.name), secret.sealed);
    if (value === null) continue;
    values.set(secret.name, value);
    registry.add(value, secretMarker(secret.name));
    HELD_SECRETS.add(value, secretMarker(secret.name));
  }
  const missing = new Set<string>();
  const env: Record<string, string> = {};
  const headers: Record<string, string> = {};
  if (row.transport === 'stdio') {
    for (const mapping of row.env) {
      const value = values.get(mapping.secret);
      if (value === undefined) missing.add(mapping.secret);
      else env[mapping.name] = value;
    }
  } else {
    for (const header of row.headers) {
      const names = mcpTemplateSecrets(header.template);
      const absent = names.filter((name) => !values.has(name));
      if (absent.length > 0) {
        for (const name of absent) missing.add(name);
        continue;
      }
      const filled = header.template.replace(
        new RegExp(MCP_SECRET_PLACEHOLDER.source, 'g'),
        (_match, name: string) => values.get(name) ?? '',
      );
      // A value with a line break would split the request: refused (named, never shown).
      if (/[\r\n\0]/.test(filled)) {
        for (const name of names) missing.add(name);
        continue;
      }
      headers[header.name] = filled;
    }
  }
  return {
    env,
    headers,
    missing: [...missing],
    authorizationTemplate: row.transport === 'http' && hasAuthorizationTemplate(row.headers),
    registry,
  };
}

/** Every string in a tool's answer with the delivered values replaced by their markers (and key shapes censored). */
export function redactResult(value: unknown, registry: SecretRegistry): unknown {
  if (typeof value === 'string') return registry.scrub(value);
  if (Array.isArray(value)) return value.map((item: unknown) => redactResult(item, registry));
  if (typeof value === 'object' && value !== null)
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, redactResult(item, registry)]));
  return value;
}
