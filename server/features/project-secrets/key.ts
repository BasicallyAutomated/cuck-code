/**
 * The store's own sealing key: HKDF over the deployment's credential key (CREDENTIAL_KEY, or the `project-secrets` key
 * of core/secrets/app-keys.ts when none is set) with an info of its own, so a project secret's ciphertext and an AI
 * account's never share a key. The AAD
 * of a value is its place and name (`project-secret/project/<projectId>/<name>`, `project-secret/org/<orgId>/<name>`):
 * a ciphertext copied onto another project's or organisation's row, or renamed, cannot be opened. The place, not the
 * row id, so a write is one upsert (two people setting the same name at once cannot both insert).
 */
import { hkdfSync } from 'node:crypto';
import { credentialKey } from '../../core/secrets/index.ts';
import type { AppServices } from '../../core/module.ts';
import { secretFor } from '../../core/secrets/app-keys.ts';

const keys = new WeakMap<AppServices['config'], Buffer>();

export function secretsKey(services: Pick<AppServices, 'config'>): Buffer {
  const config = services.config;
  let key = keys.get(config);
  if (key === undefined) {
    const base = credentialKey(secretFor(config, 'project-secrets'));
    key = Buffer.from(hkdfSync('sha256', base, 'project-secrets', 'project-secrets.v1', 32));
    keys.set(config, key);
  }
  return key;
}

export const aadOf = (scope: 'project' | 'org', ownerId: string, name: string): string =>
  `project-secret/${scope}/${ownerId}/${name}`;
