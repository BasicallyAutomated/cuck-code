/**
 * The agent's `install_packages` and `list_toolbox_images` (A2.8, tier 2) for one project's sessions, over its
 * sandbox: an `InstallAccess` (packages/agent-runtime › tools/installs) that installs for real, in the RUNNING
 * sandbox through its egress proxy, and remembers the install into the project's warm image (A3.18, the runner's
 * `install` op, runner/src/warm/warm.ts). Nothing here opens a network: a project whose network is off is answered
 * `refused`, with what to turn on (Code › Network › Package registries, which only a project's manager can change).
 *
 * Wiring (the session's tool sets): `createInstallToolSet(projectInstallAccess(...))` in `extraToolSets`, built where
 * the session's project and sandbox are known (server/features/sessions › the code profile's tool sets).
 */
import type { InstallAccess, InstallAnswer, ToolboxImageInfo } from '@cuckcode/agent-runtime/tools';
import { imageRef, TOOLBOX_CATALOGUE } from '../../../runner/src/images/index.ts';
import type { SandboxService } from './service.ts';

export interface ProjectInstallTarget {
  readonly runnerId: string;
  /** The project's sandbox (made if needed, with the project's current network). */
  readonly sandboxId: () => Promise<string>;
  /** The project's network setting now (`off`: nothing can be downloaded). */
  readonly network: () => Promise<'off' | 'registries' | 'custom'>;
}

export function toolboxImages(): readonly ToolboxImageInfo[] {
  return TOOLBOX_CATALOGUE.map((image) => ({
    id: image.id,
    title: image.title,
    description: image.description,
    managers: image.managers,
    ref: imageRef(image),
  }));
}

export function projectInstallAccess(
  sandboxes: Pick<SandboxService, 'install'>,
  target: ProjectInstallTarget,
): InstallAccess {
  return {
    images: toolboxImages,
    async install(request, signal): Promise<InstallAnswer> {
      if (signal.aborted) return { status: 'refused', reason: 'cancelled' };
      if ((await target.network()) === 'off') {
        return {
          status: 'refused',
          reason:
            'this project’s network is off, so nothing can be downloaded; a manager of the project can turn on Package registries in Code › Network',
        };
      }
      if (request.baseImage !== null) {
        return {
          status: 'refused',
          reason:
            'a session installs on its project’s own image; pick a toolbox image in the project’s settings instead',
        };
      }
      const sandboxId = await target.sandboxId();
      const result = await sandboxes.install(target.runnerId, sandboxId, {
        manager: request.manager,
        packages: request.packages,
      });
      if (result.exitCode !== 0) {
        return {
          status: 'refused',
          reason: `${request.manager} failed in the sandbox (exit ${String(result.exitCode)}): ${result.output.slice(-600)}`,
        };
      }
      if (!result.remembered) {
        return {
          status: 'installed',
          packages: request.packages,
          rememberedAs: null,
        };
      }
      return {
        status: 'installed',
        packages: request.packages,
        rememberedAs: `the project's warm image ${result.status.key?.slice(0, 12) ?? ''} (${result.landed === 'sandbox' ? 'also in this sandbox now' : 'from the next sandbox on'})`,
      };
    },
  };
}
