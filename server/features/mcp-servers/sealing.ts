/**
 * The seal of MCP servers' credentials (D9, D10): AES-256-GCM (server/core/secrets/seal.ts) under a key of their own,
 * HKDF over the app secret's `mcp-servers` purpose (server/core/secrets/app-keys.ts), so an MCP secret's ciphertext
 * and a project secret's never share a key. Every value's AAD names the row it belongs to, so a ciphertext copied onto
 * another entry, another person's token row or another flow fails to open.
 *
 *   a secret            mcp-secret/<serverId>/<NAME>
 *   a client secret     mcp-client/<serverId>                (the entry's hand-registered client)
 *   a token row's part  mcp-token/<tokenRowId>/<access|refresh|client>
 *   a flow's verifier   mcp-flow/<sha256(state)>
 */
import { hkdfSync } from 'node:crypto';
import type { AppServices } from '../../core/module.ts';
import { secretFor } from '../../core/secrets/app-keys.ts';
import { credentialKey, open, seal } from '../../core/secrets/index.ts';

const keys = new WeakMap<AppServices['config'], Buffer>();

function mcpKey(services: Pick<AppServices, 'config'>): Buffer {
  const config = services.config;
  let key = keys.get(config);
  if (key === undefined) {
    const base = credentialKey(secretFor(config, 'mcp-servers'));
    key = Buffer.from(hkdfSync('sha256', base, 'mcp-servers', 'mcp-servers.v1', 32));
    keys.set(config, key);
  }
  return key;
}

export const secretAad = (serverId: string, name: string): string => `mcp-secret/${serverId}/${name}`;
export const clientSecretAad = (serverId: string): string => `mcp-client/${serverId}`;
export const tokenAad = (tokenId: string, part: 'access' | 'refresh' | 'client'): string =>
  `mcp-token/${tokenId}/${part}`;
export const flowAad = (stateHash: string): string => `mcp-flow/${stateHash}`;

export function sealValue(services: Pick<AppServices, 'config'>, aad: string, value: string): string {
  return seal(mcpKey(services), aad, value);
}

/** The value, or null when it cannot be opened (the app secret changed, or the row was moved). */
export function openValue(services: Pick<AppServices, 'config'>, aad: string, sealed: string | null): string | null {
  if (sealed === null) return null;
  try {
    return open(mcpKey(services), aad, sealed);
  } catch {
    return null;
  }
}
