/**
 * The hub link's wire: what a paired hub's plugin and this server send each other (ledger P.1). One file, imported
 * by both sides (the server's contract, src/api/contract/hub.ts, and the plugin through `@cuckcode/sdk/hub`), so the
 * two cannot drift. Self-contained on purpose: it imports nothing outside this package, which is what lets the hub
 * surface be published without the app around it.
 *
 * Two directions:
 *  - plugin → server: pairing (a one-time code a server admin made), the version handshake, business mapping, the
 *    person lookup, cancelling a pairing the plugin refuses, and (API 1.1) the workspace bridge: a short-lived
 *    credential to call this server's workspace API AS one mapped hub person, in one mapped business. The plugin
 *    authenticates with the `pluginToken` pairing answered (`Authorization: Bearer …`).
 *  - server → hub: the health check and the outbox (spend, insight and audit rows buffered while the hub was away),
 *    at `apiBase` + HUB_PLUGIN_PATHS, with the `serviceCredential` the plugin handed over at pairing.
 */

/** A version string, `<major>.<minor>`. */
export type HubApiVersionString = `${number}.${number}`;

/** A paired hub's identity as pairing records it. */
export interface HubIdentity {
  /** The OpenID Connect issuer, exactly as its discovery document names it (https). */
  readonly issuer: string;
  /** What people see ("Sign in with <name>"). */
  readonly name: string;
  /** The base URL of the plugin's routes on the hub (HUB_PLUGIN_PATHS are appended). */
  readonly apiBase: string;
}

/** The plugin's side of the handshake. */
export interface HubPluginVersion {
  /** The plugin's own release (semver `x.y.z`). */
  readonly version: string;
  /** The hub API it speaks (`<major>.<minor>`). */
  readonly apiVersion: string;
}

/** The server's side of the handshake. */
export interface HubServerVersion {
  readonly version: string;
  readonly apiVersion: HubApiVersionString;
  /** The oldest plugin release this server accepts. */
  readonly minPluginVersion: string;
}

export interface HubPairRequest {
  /** The one-time pairing code (shown once in Settings › Hub link). */
  readonly code: string;
  readonly hub: HubIdentity;
  readonly plugin: HubPluginVersion;
  /** The hub's registered sign-in client for this server (its OpenID Connect provider). */
  readonly oidc: { readonly clientId: string; readonly clientSecret?: string };
  /** What this server presents when it calls the plugin's routes (stored sealed; never shown again). */
  readonly serviceCredential: string;
}

export interface HubPairResult {
  readonly hubId: string;
  /** The plugin's bearer for this server's hub routes: shown once, stored hashed. */
  readonly pluginToken: string;
  readonly server: HubServerVersion;
  /** The redirect URI to register on the hub's sign-in client. */
  readonly redirectUri: string;
}

export interface HubHandshakeRequest {
  readonly plugin: HubPluginVersion;
}

export interface HubHandshakeResult {
  readonly hubId: string;
  readonly server: HubServerVersion;
}

/** Maps one hub business onto one organisation here: an existing one, or a new one owned by a mapped person. */
export interface MapHubBusinessRequest {
  readonly name: string;
  readonly slug: string;
  /** Exactly one of the two. */
  readonly orgId?: string;
  readonly createOrg?: { readonly ownerSubject: string };
}

export interface HubBusinessMapping {
  readonly businessId: string;
  readonly name: string;
  readonly slug: string;
  readonly orgId: string;
  readonly orgName: string;
}

export interface HubPersonMapping {
  /** The hub's OpenID Connect subject (its person id). */
  readonly subject: string;
  readonly userId: string;
  readonly displayName: string;
}

/**
 * The workspace bridge (API 1.1): the plugin asks to act AS one hub person in one of the hub's businesses. `businesses`
 * is every business the hub says the person is in NOW (the same claim an id token carries): the server syncs the
 * person's hub-given memberships with it, exactly as at a sign-in, so a person who left a business loses its
 * organisation here, and every earlier credential naming it, at the next call. The person must have signed in
 * through the hub once (their subject is mapped); `businessId` must be mapped and among `businesses`.
 */
export interface HubDelegateRequest {
  /** The hub's OpenID Connect subject of the person. */
  readonly subject: string;
  /** The business to act in (one credential is one organisation, never several). */
  readonly businessId: string;
  /** Every business the person is in at the hub now. */
  readonly businesses: readonly string[];
}

/**
 * A delegated credential: `Authorization: Bearer <token>` on this server's ordinary workspace endpoints (the Code
 * API, the session streams, the realtime `hello`), as `userId`, pinned to `orgId`. It carries no server rights and
 * no recent proof of identity (sensitive account actions refuse it). It ends at `expiresAt`, when the hub is
 * unpaired, when the business is unmapped, and when the person leaves the business at the hub (a later
 * `HubDelegateRequest` or sign-in without it). Shown once; the server keeps a SHA-256.
 */
export interface HubDelegation {
  readonly token: string;
  readonly expiresAt: string;
  readonly userId: string;
  readonly orgId: string;
  readonly businessId: string;
}

/** Why the plugin cancels a pairing the server accepted (the server logs it). */
export const HUB_CANCEL_REASONS = ['incompatible-version', 'declined'] as const;
export type HubCancelReason = (typeof HUB_CANCEL_REASONS)[number];

/** POST HUB_SERVER_PATHS.cancel: the link and every membership it gave go, exactly as an admin's unpair. */
export interface HubCancelPairingRequest {
  readonly reason: HubCancelReason;
}

/** What the outbox carries. */
export const HUB_OUTBOX_KINDS = ['spend', 'insight', 'audit'] as const;
export type HubOutboxKind = (typeof HUB_OUTBOX_KINDS)[number];

/** A JSON value (a row's payload). */
export type HubJson = string | number | boolean | null | readonly HubJson[] | { readonly [key: string]: HubJson };

export interface HubOutboxRow {
  /** Stable across retries: the hub stores each id once (its idempotency key). */
  readonly id: string;
  readonly kind: HubOutboxKind;
  readonly occurredAt: string;
  /** The hub business it belongs to, when it belongs to one. */
  readonly businessId: string | null;
  /** The hub person it is about, when there is one. */
  readonly subject: string | null;
  readonly payload: Readonly<Record<string, HubJson>>;
}

/** POST `apiBase` + HUB_PLUGIN_PATHS.outbox. */
export interface HubOutboxDelivery {
  readonly hubId: string;
  readonly rows: readonly HubOutboxRow[];
}

/** The ids the hub now holds (new or already held): the server never sends those again. */
export interface HubOutboxReceipt {
  readonly accepted: readonly string[];
}

/** GET `apiBase` + HUB_PLUGIN_PATHS.health. */
export interface HubHealth {
  readonly ok: boolean;
  readonly apiVersion: string;
  readonly pluginVersion: string;
}

/** The plugin's routes this server calls, relative to `apiBase`. */
export const HUB_PLUGIN_PATHS = { health: '/health', outbox: '/outbox' } as const;

/** This server's hub routes the plugin calls (relative to the server's API origin). */
export const HUB_SERVER_PATHS = {
  pair: '/v1/hub/pair',
  handshake: '/v1/hub/handshake',
  business: '/v1/hub/businesses/:businessId',
  person: '/v1/hub/people/:subject',
  /** API 1.1. */
  delegate: '/v1/hub/delegations',
  /** API 1.1. */
  cancel: '/v1/hub/pairing/cancel',
} as const;

/** The app's page the hub sends a person back to (this server's redirect URI is APP_URL + it). */
export const HUB_SIGN_IN_CALLBACK_PATH = '/hub-sign-in';

/** The plugin bearer's prefix (it is opaque otherwise). */
export const HUB_PLUGIN_TOKEN_PREFIX = 'cchub_';

/** A delegated credential's prefix (HubDelegation.token). */
export const HUB_DELEGATION_TOKEN_PREFIX = 'cchubd_';
