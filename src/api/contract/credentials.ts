/**
 * Credentials (2026-11-24): the person's stored API keys, logins, SSH keys, secrets and sets of environment
 * variables, which agents use BY NAME. A value goes in once (create, or replace) and is never answered again: every
 * read is its name, type, rules, a mask (the last four characters of a long value) and a fingerprint to recognise it
 * by. An agent refers to one by placeholder (`$NAME` in a command it runs with run_with_credentials, `{{cred:NAME}}` in
 * an http_request); the server swaps the value in at the tool boundary and scrubs it from everything that comes back
 * (docs/architecture/credentials.md).
 *
 * A credential is the person's own. Its rules say in which projects it may be used (all, or a list), by which tools
 * (`exec`, `http`, `browser`), to which hosts (http), and whether its first use in a session asks the person
 * (`trusted: false`, the default) or not. A credential kept in the linked AutoHUB (`source: 'hub'`) holds no value
 * here: it is asked for over the link at the moment of use and held in memory for that one call.
 */
import type { Id, IsoTimestamp } from './common.ts';
import { defineApi, endpoint, type RequestOptions } from './define.ts';

export const CREDENTIAL_TYPES = ['api_key', 'login', 'ssh_key', 'secret', 'env_set'] as const;
export type CredentialType = (typeof CREDENTIAL_TYPES)[number];

export const CREDENTIAL_TOOLS = ['exec', 'http', 'browser'] as const;
export type CredentialTool = (typeof CREDENTIAL_TOOLS)[number];

/** A credential's name: what the agent writes. Upper case, digits and `_`, not starting with `CC_`. */
export const CREDENTIAL_NAME_PATTERN = /^(?!CC_)[A-Z][A-Z0-9_]{1,63}$/;
/** A field of an `env_set`: an environment variable name. */
export const CREDENTIAL_ENV_NAME_PATTERN = /^(?!CC_)[A-Za-z_][A-Za-z0-9_]{0,127}$/;
/** A secret value is at least this long: a shorter one could not be told apart from ordinary text in output. */
export const MIN_CREDENTIAL_SECRET_LENGTH = 8;
export const MAX_CREDENTIAL_VALUE_LENGTH = 32_768;
/** A host an http credential may go to: `api.example.com` or `host:port` (lower case). */
export const CREDENTIAL_HOST_PATTERN =
  /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)*[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?::\d{1,5})?$/;

/** One field a type holds: its key (the placeholder's `.field`), whether it is secret, whether it must be given. */
export interface CredentialFieldSpec {
  readonly key: string;
  readonly secret: boolean;
  readonly required: boolean;
}

/** The fields of each type (an `env_set`'s are the variable names it is given). The first is the main value. */
export const CREDENTIAL_TYPE_FIELDS: Readonly<
  Record<Exclude<CredentialType, 'env_set'>, readonly CredentialFieldSpec[]>
> = {
  api_key: [{ key: 'value', secret: true, required: true }],
  secret: [{ key: 'value', secret: true, required: true }],
  login: [
    { key: 'password', secret: true, required: true },
    { key: 'username', secret: false, required: true },
    // A TOTP seed (base32): the server turns it into the current six-digit code; the seed itself is never delivered.
    { key: 'totp', secret: true, required: false },
  ],
  ssh_key: [
    { key: 'privateKey', secret: true, required: true },
    { key: 'passphrase', secret: true, required: false },
  ],
};

export interface CredentialRules {
  /** The projects it may be used in; null: every project. */
  readonly projectIds: readonly Id[] | null;
  readonly tools: readonly CredentialTool[];
  /** The hosts an http request may send it to (none: http cannot use it). */
  readonly hosts: readonly string[];
  /** True: its first use in a session is not asked about (the person's trust rule for this credential). */
  readonly trusted: boolean;
  /**
   * True: an http request may fill this credential into its address and body as well as its headers. Off by default:
   * a value in a body can be posted somewhere public by the request itself, and one in an address is logged.
   */
  readonly fillAnywhere: boolean;
}

/** One field as a read answers it: never a secret value. */
export interface CredentialFieldView {
  readonly key: string;
  readonly secret: boolean;
  /** Whether it holds a value. */
  readonly present: boolean;
  /** A secret's last four characters when it is at least 12 long, else null; a non-secret field's value (a username). */
  readonly shown: string | null;
}

export interface Credential {
  readonly id: Id;
  readonly name: string;
  readonly type: CredentialType;
  readonly description: string;
  readonly source: 'app' | 'hub';
  /** The AutoHUB credential it stands for (source `hub`), else null. */
  readonly hubCredentialId: string | null;
  readonly fields: readonly CredentialFieldView[];
  /** Recognises the value without showing it (an HMAC under this install's key, 12 hex); null for a hub credential. */
  readonly fingerprint: string | null;
  readonly rules: CredentialRules;
  /** The environment variables a command run with it receives. */
  readonly env: readonly string[];
  /** The placeholders an http request may hold. */
  readonly placeholders: readonly string[];
  readonly createdAt: IsoTimestamp;
  readonly updatedAt: IsoTimestamp;
  readonly lastUsedAt: IsoTimestamp | null;
}

/** A credential a linked AutoHUB offers this app (the person chose to share it): names and masks only. */
export interface HubCredentialOffer {
  readonly hubCredentialId: string;
  /** The link of the hub that offers it (accounts phase 4b: several hubs may be paired; an older engine: absent). */
  readonly linkId?: string;
  readonly name: string;
  readonly type: CredentialType;
  readonly description: string;
  readonly mask: string | null;
  /** Already linked here as this credential (its id), else null. */
  readonly linkedAs: Id | null;
}

export interface CredentialList {
  readonly items: readonly Credential[];
  /** The linked AutoHUB's shared credentials: `state` says why there are none (`not-linked`, `not-offered`, `error`). */
  readonly hub: {
    readonly state: 'ok' | 'not-linked' | 'not-offered' | 'not-yours' | 'error';
    readonly items: readonly HubCredentialOffer[];
  };
}

export interface CreateCredentialRequest {
  readonly name: string;
  readonly type: CredentialType;
  readonly description?: string;
  /** Every field's value (an `env_set`: variable name → value). Write-only. */
  readonly fields: Readonly<Record<string, string>>;
  readonly rules: CredentialRules;
}

export interface UpdateCredentialRequest {
  readonly description?: string;
  readonly rules?: CredentialRules;
}

/** Replaces the values (all of them: a field left out is emptied when it is optional). Write-only. */
export interface ReplaceCredentialValueRequest {
  readonly fields: Readonly<Record<string, string>>;
}

export interface LinkHubCredentialRequest {
  readonly hubCredentialId: string;
  /** Which hub's (its offer's `linkId`); none: the first hub that offers that id, the primary link's first. */
  readonly linkId?: string;
  /** The name agents use here (default: the hub's name). */
  readonly name?: string;
  readonly rules: CredentialRules;
}

/** One use of a credential: who, which tool, which host, how it ended. Never a value. */
export interface CredentialUseEntry {
  readonly id: Id;
  readonly at: IsoTimestamp;
  readonly tool: CredentialTool;
  /** The host an http request went to (null for a command). */
  readonly host: string | null;
  readonly sessionId: Id | null;
  readonly projectId: Id | null;
  /** `used`, or why it was not: `refused` (a rule), `declined` (the person), `failed` (could not be opened). */
  readonly outcome: 'used' | 'refused' | 'declined' | 'failed';
  readonly detail: string;
}

export interface CredentialUseList {
  readonly items: readonly CredentialUseEntry[];
}

// @gen:types

export const credentialsApi = defineApi({
  endpoints: {
    listCredentials: endpoint.get('/v1/credentials').returns<CredentialList>(),
    createCredential: endpoint.post('/v1/credentials').body<CreateCredentialRequest>().returns<Credential>(),
    updateCredential: endpoint
      .patch('/v1/credentials/:credentialId')
      .body<UpdateCredentialRequest>()
      .returns<Credential>(),
    replaceCredentialValue: endpoint
      .put('/v1/credentials/:credentialId/value')
      .body<ReplaceCredentialValueRequest>()
      .returns<Credential>(),
    deleteCredential: endpoint.delete('/v1/credentials/:credentialId').returns<null>(),
    listCredentialUses: endpoint.get('/v1/credentials/:credentialId/uses').returns<CredentialUseList>(),
    linkHubCredential: endpoint.post('/v1/credentials/hub').body<LinkHubCredentialRequest>().returns<Credential>(),
    // @gen:endpoints
  },
  client: ({ request }) => ({
    /** The person's credentials (never a value) and the linked AutoHUB's shared ones. */
    listCredentials: (options?: RequestOptions) => request('listCredentials', {}, options),
    createCredential: (body: CreateCredentialRequest, options?: RequestOptions) =>
      request('createCredential', { body }, options),
    updateCredential: (credentialId: Id, body: UpdateCredentialRequest, options?: RequestOptions) =>
      request('updateCredential', { path: { credentialId }, body }, options),
    replaceCredentialValue: (credentialId: Id, body: ReplaceCredentialValueRequest, options?: RequestOptions) =>
      request('replaceCredentialValue', { path: { credentialId }, body }, options),
    deleteCredential: (credentialId: Id, options?: RequestOptions) =>
      request('deleteCredential', { path: { credentialId } }, options),
    listCredentialUses: (credentialId: Id, options?: RequestOptions) =>
      request('listCredentialUses', { path: { credentialId } }, options),
    linkHubCredential: (body: LinkHubCredentialRequest, options?: RequestOptions) =>
      request('linkHubCredential', { body }, options),
    // @gen:client
  }),
});
