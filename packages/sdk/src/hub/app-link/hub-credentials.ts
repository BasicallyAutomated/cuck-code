/**
 * Hub API 2.6 (capability `hubCredentials`; 2026-11-24).
 *
 * The person's AutoHUB credentials, used by this app's agents BY NAME. The hub lists only what its person chose to
 * share with this install (names, types and masks, never a value); the app asks for ONE value at the moment of use,
 * over the link's signed requests, and holds it in memory for that one tool call: it never stores, logs or forwards
 * it, and scrubs it out of everything the call returns. Every call is answered for the link's OWNER, never a person a
 * body names.
 *
 *   list    POST APP_LINK_HUB_CREDENTIALS_PATHS.list    what the owner shared with this install
 *   reveal  POST APP_LINK_HUB_CREDENTIALS_PATHS.reveal  one credential's fields, for one use the hub may audit
 *
 * `reveal` names the use (`exec` or `http`, the host an http request goes to, the app's project and session ids as
 * opaque labels for the hub's audit log): the hub may refuse a use its own rules do not allow (`refused`), and a
 * credential no longer shared answers `not-shared`. HTTP errors are link refusals only.
 */

export const APP_LINK_HUB_CREDENTIALS_PATHS = {
  list: '/app/credentials/list',
  reveal: '/app/credentials/reveal',
} as const;

export const APP_LINK_HUB_CREDENTIAL_TYPES = ['api_key', 'login', 'ssh_key', 'secret', 'env_set'] as const;
export type AppLinkHubCredentialType = (typeof APP_LINK_HUB_CREDENTIAL_TYPES)[number];

export const APP_LINK_HUB_CREDENTIALS_LIMITS = {
  credentials: 200,
  id: 200,
  name: 64,
  description: 300,
  fields: 50,
  fieldKey: 128,
  value: 32_768,
} as const;

/** One credential the owner shared with this install: everything but a value. */
export interface AppLinkHubCredentialInfo {
  readonly credentialId: string;
  /** The name the hub gives it (`[A-Z][A-Z0-9_]*`); the app may link it under another. */
  readonly name: string;
  readonly type: AppLinkHubCredentialType;
  readonly description: string;
  /** A long secret's last four characters, else null. */
  readonly mask: string | null;
}

export interface AppLinkHubCredentialsListAnswer {
  readonly credentials: readonly AppLinkHubCredentialInfo[];
}

export interface AppLinkHubCredentialRevealRequest {
  readonly credentialId: string;
  readonly use: {
    readonly tool: 'exec' | 'http' | 'browser';
    /** The host an http request goes to; null for a command. */
    readonly host: string | null;
    /** The app's project and session (labels for the hub's audit; the hub resolves nothing by them). */
    readonly projectId: string | null;
    readonly sessionId: string | null;
  };
}

export type AppLinkHubCredentialRevealAnswer =
  | {
      readonly state: 'ok';
      readonly credentialId: string;
      readonly type: AppLinkHubCredentialType;
      /** Every field's value (`value`, or `password`/`username`/`totp`, or an env set's variables). */
      readonly fields: Readonly<Record<string, string>>;
    }
  | { readonly state: 'not-shared' | 'refused'; readonly credentialId: string; readonly message: string };

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const text = (value: unknown, max: number): string | null =>
  typeof value === 'string' && value.length <= max ? value : null;
const isType = (value: unknown): value is AppLinkHubCredentialType =>
  typeof value === 'string' && (APP_LINK_HUB_CREDENTIAL_TYPES as readonly string[]).includes(value);
const NAME = /^(?!CC_)[A-Z][A-Z0-9_]{1,63}$/;
const LIMITS = APP_LINK_HUB_CREDENTIALS_LIMITS;

function infoOf(value: unknown): AppLinkHubCredentialInfo | null {
  if (!isRecord(value)) return null;
  const credentialId = text(value['credentialId'], LIMITS.id);
  const name = text(value['name'], LIMITS.name);
  if (credentialId === null || credentialId === '' || name === null || !NAME.test(name) || !isType(value['type']))
    return null;
  const mask = value['mask'] === null ? null : text(value['mask'], 4);
  return {
    credentialId,
    name,
    type: value['type'],
    description: text(value['description'], LIMITS.description) ?? '',
    mask: mask === '' ? null : mask,
  };
}

/** The hub's list; an entry this app cannot read is dropped, a malformed answer is null. */
export function parseHubCredentialsList(value: unknown): AppLinkHubCredentialsListAnswer | null {
  if (!isRecord(value) || !Array.isArray(value['credentials'])) return null;
  return {
    credentials: (value['credentials'] as unknown[])
      .map(infoOf)
      .filter((info): info is AppLinkHubCredentialInfo => info !== null)
      .slice(0, LIMITS.credentials),
  };
}

/** The hub's reveal answer; null when malformed (too many fields, a value too long, a key that is not a name). */
export function parseHubCredentialReveal(value: unknown): AppLinkHubCredentialRevealAnswer | null {
  if (!isRecord(value)) return null;
  const credentialId = text(value['credentialId'], LIMITS.id);
  if (credentialId === null || credentialId === '') return null;
  if (value['state'] === 'not-shared' || value['state'] === 'refused') {
    return { state: value['state'], credentialId, message: text(value['message'], 500) ?? '' };
  }
  if (value['state'] !== 'ok' || !isType(value['type']) || !isRecord(value['fields'])) return null;
  const entries = Object.entries(value['fields']);
  if (entries.length === 0 || entries.length > LIMITS.fields) return null;
  const fields: Record<string, string> = {};
  for (const [key, field] of entries) {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key) || key.length > LIMITS.fieldKey) return null;
    const checked = text(field, LIMITS.value);
    if (checked === null) return null;
    fields[key] = checked;
  }
  return { state: 'ok', credentialId, type: value['type'], fields };
}
