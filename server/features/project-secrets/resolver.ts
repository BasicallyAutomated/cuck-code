/**
 * The resolver (A3.14): a project's secrets for the exec path, as a `SecretEnvSource` (./env.ts). It is built when a
 * tool host is (cheap: it holds the caller and the project, opens nothing) and turns names into values only when
 * `resolve()` is called, which server/features/code/sandbox-execution.ts does at the runner's exec boundary and
 * nowhere else. Each call opens its own tenant transaction as the caller, so the rights are those of the moment
 * the command runs, not of the moment the host was built.
 *
 * Contributors (A3.19's canary secrets) add variables delivered and redacted the same way; a store secret of the
 * same name wins.
 */
import type { Kysely } from 'kysely';
import type { Principal } from '../../core/auth/principal.ts';
import type { CoreTables } from '../../core/db/database.ts';
import { withTenant } from '../../core/db/tenancy.ts';
import type { AppServices } from '../../core/module.ts';
import { HELD_SECRETS, SecretRegistry, secretMarker, type Secret } from '../../core/secrets/index.ts';
import type { SecretEnvContributor, SecretEnvSource } from './env.ts';
import type { SecretRights } from './rights.ts';
import { deliver, namesFor, type SecretsEnv } from './service.ts';

const contributors = new WeakMap<AppServices, SecretEnvContributor[]>();

/** Registers a contributor of extra variables (A3.19). */
export function addSecretEnvContributor(services: AppServices, contributor: SecretEnvContributor): void {
  const list = contributors.get(services) ?? [];
  list.push(contributor);
  contributors.set(services, list);
}

export interface ResolverOptions {
  /** A different rights port (the proof's mutants). */
  readonly rights?: SecretRights;
  /** Counts each call, for the proof that values are opened at the boundary only. */
  readonly onResolve?: (kind: 'deliver' | 'redact') => void;
  /** The commands run in a sandbox (A3.19's canaries are planted only there); default false. */
  readonly sandbox?: boolean;
}

/** `principal`'s view of `projectId`'s secrets, for the commands it runs there. */
export function secretEnvFor(
  services: AppServices,
  principal: Principal,
  projectId: string,
  options: ResolverOptions = {},
): SecretEnvSource {
  const scope = { userId: principal.userId, orgId: principal.org?.id ?? null };
  const env = (db: Kysely<CoreTables>): SecretsEnv =>
    options.rights === undefined ? { db, services } : { db, services, rights: options.rights };
  const contributed = async (): Promise<ReadonlyMap<string, Secret>> => {
    const extra = new Map<string, Secret>();
    for (const contributor of contributors.get(services) ?? []) {
      for (const [name, value] of await contributor.contribute({
        projectId,
        orgId: scope.orgId,
        userId: scope.userId,
        sandbox: options.sandbox === true,
      })) {
        HELD_SECRETS.add(value.reveal(), secretMarker(name));
        extra.set(name, value);
      }
    }
    return extra;
  };
  const values = async (stamp: boolean): Promise<ReadonlyMap<string, Secret>> => {
    const stored = await withTenant(services.db, scope, (db) => deliver(env(db), principal, projectId, { stamp }));
    const merged = new Map(await contributed());
    for (const [name, value] of stored) merged.set(name, value);
    return merged;
  };
  return {
    names: () => withTenant(services.db, scope, (db) => namesFor(env(db), principal, projectId)),
    async resolve() {
      options.onResolve?.('deliver');
      return values(true);
    },
    async redactor() {
      options.onResolve?.('redact');
      const registry = new SecretRegistry();
      for (const [name, value] of await values(false)) registry.add(value.reveal(), secretMarker(name));
      return registry;
    },
  };
}
