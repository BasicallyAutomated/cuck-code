/**
 * The app's keys, one per use, all derived from ONE secret (L.2, strip step 1).
 *
 * Local mode keeps one app secret that persists in the vault (./app-secret.ts: the OS keychain, or a 0600 file under
 * the app folder on a headless box) and derives every key from it with HKDF and a label of its own, so a share link's
 * key never opens a webhook secret and the other way round. Only LOCAL_TOKEN stays per launch. What a launch signed
 * or sealed, the next launch verifies or opens.
 *
 * A purpose's own code may still derive further (previews' `capabilityKey`, `credentialKey`, the project-secrets
 * HKDF).
 *
 * Add a purpose here, never a new read of `config.SERVER_SECRET`: the label table is the one place that says which
 * keys exist, and its unit test proves no two labels are the same.
 */
import { hkdfSync } from 'node:crypto';

/**
 * Every use of the app secret, by kind: a `credential` purpose takes CREDENTIAL_KEY as given when the environment sets
 * one (accounts, project secrets and the link's seal), a `secret` purpose never does.
 */
export const APP_KEY_PURPOSES = {
  /** Share links and build capabilities (previews/capability.ts, A2c.3, A2c.5). */
  previews: 'secret',
  /** Trigger webhook signing secrets, sealed at rest (triggers/{routes,inbound,outbound}.ts, A2b.5). */
  webhooks: 'secret',
  /** Signed download links of uploads (uploads/repo.ts). */
  uploads: 'secret',
  /** The project-secrets store (project-secrets/key.ts, A3.14). */
  'project-secrets': 'credential',
  /** AI-account credentials (accounts/context.ts). */
  credentials: 'credential',
  /** The hub link's sealed credentials (hub-link/pairing.ts). */
  'hub-link-seal': 'credential',
  /** The hub link's pairing codes (hub-link/pairing.ts). */
  'hub-link-codes': 'secret',
  /** The app link's device key, sealed at rest (app-link/key.ts, L.19). */
  'app-link': 'credential',
  /** The worker gateway's TLS private key, sealed at rest (machines/gateway-state.ts, L.18). */
  'worker-gateway': 'credential',
  /** The LAN swarm's device keys for the instances this app uses, sealed at rest (swarm/links.ts, L.23). */
  swarm: 'credential',
  /** Outside MCP servers' secrets and OAuth tokens, sealed at rest (mcp-servers/credentials.ts, D9/D10). */
  'mcp-servers': 'credential',
  /** The person's credentials store, sealed at rest (credentials/sealing.ts): values agents use by placeholder only. */
  'credential-store': 'credential',
  /** SSH machines' credentials (a private key, or a project secret's name), sealed at rest (machines/ssh/service.ts). */
  'ssh-machines': 'credential',
  /** One-time sign-in codes (auth/service.ts; the old hosted build only). */
  'auth-codes': 'secret',
  /** The developers module's webhook secrets (developers/*; the old hosted build only). */
  developers: 'secret',
  /** Authenticator (TOTP) secrets (security/*; the old hosted build only). */
  security: 'secret',
  /** Signed privacy-export links (privacy/service.ts; the old hosted build only). */
  privacy: 'secret',
} as const satisfies Record<string, 'secret' | 'credential'>;

export type AppKeyPurpose = keyof typeof APP_KEY_PURPOSES;

// Fixed and brand-neutral on purpose: the salt and the labels are part of every key, so a rebrand must never change
// them (it would make every stored value unreadable).
const APP_KEY_SALT = 'app-secret.v1';

/** The HKDF info of one purpose's key. */
export const appKeyLabel = (purpose: AppKeyPurpose): string => `app-key/${purpose}/v1`;

/** One purpose's key from the app secret: 32 bytes, base64url (a string, as every consumer took SERVER_SECRET). */
export function deriveAppKey(appSecret: string, purpose: AppKeyPurpose): string {
  return Buffer.from(hkdfSync('sha256', appSecret, APP_KEY_SALT, appKeyLabel(purpose), 32)).toString('base64url');
}

export interface AppKeyConfig {
  readonly SERVER_SECRET: string;
  readonly CREDENTIAL_KEY?: string | undefined;
}

/**
 * The secret a purpose signs or seals with: derived from the app secret (SERVER_SECRET holds it, read from the vault
 * at start), except that a CREDENTIAL_KEY from the environment is used as given for the credential kind (a key from
 * the environment is held in memory, A4h.3).
 */
export function secretFor(config: AppKeyConfig, purpose: AppKeyPurpose): string {
  const kind = APP_KEY_PURPOSES[purpose];
  if (kind === 'credential' && config.CREDENTIAL_KEY !== undefined) return config.CREDENTIAL_KEY;
  return deriveAppKey(config.SERVER_SECRET, purpose);
}
