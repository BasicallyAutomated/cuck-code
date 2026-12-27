/**
 * Credentials kept in the linked AutoHUB (hub API 2.6, capability `hubCredentials`;
 * packages/sdk/src/hub/app-link/hub-credentials.ts). This app lists what the owner shared with this install (names,
 * types, masks) and, at the moment of use, asks for ONE credential's fields over the link's signed request. The value
 * lives in memory for that call (and as the scrubber's patterns: ./broker.ts); it is never written to the database, a
 * log or a transcript. A link that did not agree the capability answers `not-offered`; no link, `not-linked`.
 *
 * Accounts phase 4b: per link. Every paired hub's shared credentials are listed, each saying its link; a credential
 * linked here keeps its hub's link (`hub_link_id`, migration 0003), and its value is asked of THAT hub only (its link
 * gone: not linked any more; never another hub).
 */
import type { Kysely } from 'kysely';
import {
  CREDENTIAL_ENV_NAME_PATTERN,
  CREDENTIAL_TYPE_FIELDS,
  MIN_CREDENTIAL_SECRET_LENGTH,
  type CredentialType,
  type HubCredentialOffer,
} from '../../../src/api/contract/index.ts';
import type { CoreTables } from '../../core/db/database.ts';
import type { AppServices } from '../../core/module.ts';
import { moduleRuns } from '../../core/running-modules.ts';
import { HELD_SECRETS, secretMarker } from '../../core/secrets/index.ts';
import { hubClientOf } from '../app-link/hub-reads.ts';
import { listLinks, loadLink, type StoredLink } from '../app-link/repo.ts';
import type { FieldValues } from './fields.ts';
import type { CredentialRow } from './service.ts';

export type HubState = 'ok' | 'not-linked' | 'not-offered' | 'not-yours' | 'error';

/**
 * A link belongs to the whole install and its hub answers every signed call for the link's owner, so a hub's
 * credentials are usable only by the app user who made that link (`app_links.linked_by_user_id`). A link made before
 * that was recorded (null) is refused for everyone until it is made again.
 */
function stateOf(link: StoredLink | undefined, userId: string): Exclude<HubState, 'error'> {
  if (link === undefined) return 'not-linked';
  if (link.linked_by_user_id !== userId) return 'not-yours';
  return link.capabilities.includes('hubCredentials') ? 'ok' : 'not-offered';
}

/** The key a linked credential is known by in `hubOffers`' `linked`: its hub's link and its id there. */
export const hubCredentialKey = (linkId: string, hubCredentialId: string): string =>
  `${linkId}\u0000${hubCredentialId}`;

/** Every paired hub's link id, the primary's first (what `hubOffers` lists); none while the link module is off. */
export async function hubLinkIds(services: AppServices, db: Kysely<CoreTables>): Promise<readonly string[]> {
  return moduleRuns(services, 'app-link') ? (await listLinks(db)).map((link) => link.id) : [];
}

/**
 * The shared credentials of the hubs of `linkIds` (`hubLinkIds`; none named: the primary link's), each saying its link
 * and marked with the credential it is linked as here (`linked`, by `hubCredentialKey`). The state is `ok` when any
 * hub answered, else the first's.
 */
export async function hubOffers(
  services: AppServices,
  db: Kysely<CoreTables>,
  linked: ReadonlyMap<string, string>,
  userId: string,
  linkIds: readonly (string | undefined)[] = [undefined],
): Promise<{ readonly state: HubState; readonly items: readonly HubCredentialOffer[] }> {
  if (!moduleRuns(services, 'app-link')) return { state: 'not-linked', items: [] };
  let first: HubState | null = null;
  let answered = false;
  const items: HubCredentialOffer[] = [];
  for (const linkId of linkIds) {
    const link = await loadLink(db, linkId);
    let state: HubState = stateOf(link, userId);
    if (link !== undefined && state === 'ok') {
      try {
        const client = await hubClientOf(services, undefined, db, link.id);
        if (client === null) state = 'not-linked';
        else {
          const answer = await client.listHubCredentials(AbortSignal.timeout(10_000));
          answered = true;
          for (const item of answer.credentials)
            items.push({
              hubCredentialId: item.credentialId,
              linkId: link.id,
              name: item.name,
              type: item.type,
              description: item.description,
              mask: item.mask,
              linkedAs: linked.get(hubCredentialKey(link.id, item.credentialId)) ?? null,
            });
        }
      } catch {
        state = 'error';
      }
    }
    first ??= state;
  }
  return { state: answered ? 'ok' : (first ?? 'not-linked'), items };
}

/** One hub credential's fields for one use, or why not (a sentence for the agent; never the hub's raw error). */
export async function revealHub(
  services: AppServices,
  row: CredentialRow,
  use: {
    readonly tool: 'exec' | 'http' | 'browser';
    readonly host: string | null;
    readonly projectId: string | null;
    readonly sessionId: string | null;
  },
  signal: AbortSignal,
  userId: string,
): Promise<FieldValues | string> {
  if (row.hub_credential_id === null) return 'it is not linked from AutoHUB';
  // The hub that shared it, and only it (migration 0003 named the first link for every row of before).
  const linkId = row.hub_link_id ?? undefined;
  const link = moduleRuns(services, 'app-link') ? await loadLink(services.db, linkId) : undefined;
  const state = stateOf(link, userId);
  if (state === 'not-yours') return 'AutoHUB was linked by another person: only they can use its credentials';
  if (state === 'not-linked') return 'this app is not linked to that AutoHUB any more';
  if (state === 'not-offered') return 'that AutoHUB does not offer credentials (it is older than hub API 2.6)';
  const client = link === undefined ? null : await hubClientOf(services, undefined, undefined, link.id);
  if (client === null) return 'this app is not linked to AutoHUB any more';
  try {
    const answer = await client.revealHubCredential({ credentialId: row.hub_credential_id, use }, signal);
    if (answer.state !== 'ok')
      return answer.state === 'not-shared' ? 'AutoHUB no longer shares it' : 'AutoHUB refused this use';
    if (answer.type !== row.type) return 'AutoHUB changed its type: link it again';
    const problem = fieldsProblem(row.type, answer.fields);
    if (problem !== null) return `AutoHUB sent ${problem}`;
    // Held for the process's log scrubbing too (the broker registers them for the session's scrub).
    const marker = secretMarker(row.name);
    for (const [key, value] of Object.entries(answer.fields)) {
      if (isSecretField(row.type, key) && value !== '') HELD_SECRETS.add(value, marker);
    }
    return answer.fields;
  } catch {
    return 'AutoHUB could not be reached';
  }
}

const isSecretField = (type: CredentialType, key: string): boolean =>
  type === 'env_set' ? true : (CREDENTIAL_TYPE_FIELDS[type].find((spec) => spec.key === key)?.secret ?? false);

/**
 * Why a value the hub answered cannot be used (null: it can). An answer is held to what a stored credential is: only
 * the fields its kind defines, and no secret too short to be kept out of output. A login's `totp` is the hub's
 * current six-digit code (never its seed), which is short by nature and changes every thirty seconds.
 */
export function fieldsProblem(type: CredentialType, fields: Readonly<Record<string, string>>): string | null {
  for (const [key, value] of Object.entries(fields)) {
    if (type === 'env_set') {
      if (!CREDENTIAL_ENV_NAME_PATTERN.test(key)) return `a field (${key}) that is not an environment variable name`;
    } else if (!CREDENTIAL_TYPE_FIELDS[type].some((spec) => spec.key === key)) {
      return `a field (${key}) that a ${type} credential does not have`;
    }
    if (value.includes('\0')) return `a value for ${key} that cannot be used`;
    const shortOk = type === 'login' && key === 'totp';
    if (value !== '' && isSecretField(type, key) && !shortOk && value.length < MIN_CREDENTIAL_SECRET_LENGTH)
      return `a ${key} too short to keep out of output`;
  }
  return null;
}
