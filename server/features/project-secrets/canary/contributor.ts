/**
 * The canaries' way into every sandbox command (A3.19): an env contributor (../resolver.ts › addSecretEnvContributor),
 * so they are delivered at the runner's exec boundary and redacted from output exactly like real secrets, and a
 * real secret of the same name always wins (the store's values are merged over the contributors'). Only for commands
 * that run in a sandbox (`secretEnvFor(…, { sandbox: true })`): never on a person's own machine.
 */
import type { AppServices } from '../../../core/module.ts';
import { Secret } from '../../../core/secrets/index.ts';
import { sealingKey } from '../../accounts/context.ts';
import type { SecretEnvContributor } from '../env.ts';
import { canariesFor } from './values.ts';

export function canaryContributor(services: AppServices): SecretEnvContributor {
  return {
    contribute(project) {
      if (!project.sandbox) return Promise.resolve(new Map());
      const values = canariesFor(sealingKey(services), project.projectId);
      return Promise.resolve(new Map([...values].map(([name, value]) => [name, new Secret(value)])));
    },
  };
}
