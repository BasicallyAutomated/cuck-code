/**
 * The warm key (A3.18): what a project's cached image is OF. Two sandboxes with the same key may share an image;
 * anything that changes what the build would produce changes the key:
 *
 *   the base image reference   (the profile's, or a devcontainer's pinned one)
 *   the devcontainer file      (its hash: env and onCreateCommand come from it)
 *   the remembered setup       (every step, in order)
 *   the manifests              (each present one's hash, ./manifests.ts)
 *   the recipe version         (a change to how ./build.ts builds)
 *
 * NOT the network mode: a sandbox remade because its network was turned on or off keeps its warm image (the egress
 * lane's note: a remade sandbox must not lose its warm state).
 */
import { createHash } from 'node:crypto';
import type { SetupStep } from './setup.ts';

export const RECIPE_VERSION = 1;

export interface WarmInputs {
  readonly baseRef: string;
  readonly devcontainerHash: string | null;
  readonly setup: readonly SetupStep[];
  readonly manifests: Readonly<Record<string, string>>;
}

export function warmKey(inputs: WarmInputs): string {
  const manifests = Object.keys(inputs.manifests)
    .sort()
    .map((name) => [name, inputs.manifests[name] ?? '']);
  const canonical = JSON.stringify({
    v: RECIPE_VERSION,
    base: inputs.baseRef,
    devcontainer: inputs.devcontainerHash,
    setup: inputs.setup.map((step) => [step.manager, ...step.packages]),
    manifests,
  });
  return createHash('sha256').update(canonical, 'utf8').digest('hex');
}
