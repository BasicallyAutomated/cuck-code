/**
 * Canary secrets switched on for an app (A3.19), from the project-secrets module (../module.ts) once the server is
 * ready, so the sandboxes and the engine are up:
 *
 *   planted     every command's environment gets the project's canaries (./contributor.ts, the A3.14 seam)
 *   proxy       the same values join every egress policy the sandboxes module sends; a request the proxy refused
 *               for one is a trip, and a tripped project's sandbox is stopped and not made again (sandboxes ›
 *               useCanaries)
 *   models      every model request is scanned before it leaves (./guard.ts, engine › setModelRequestGuard)
 */
import type { AppServices } from '../../../core/module.ts';
import { sealingKey } from '../../accounts/context.ts';
import { setModelRequestGuard } from '../../engine/model-port.ts';
import { sandboxesOf } from '../../sandboxes/module.ts';
import { addSecretEnvContributor } from '../resolver.ts';
import { canaryContributor } from './contributor.ts';
import { canaryModelGuard } from './guard.ts';
import { blocked, trip, useTripSandboxes } from './trips.ts';
import { canaryNeedles } from './values.ts';

export function registerCanaries(services: AppServices): () => void {
  const key = sealingKey(services);
  addSecretEnvContributor(services, canaryContributor(services));
  setModelRequestGuard(key, canaryModelGuard(services, key));
  const sandboxes = sandboxesOf(services);
  sandboxes?.useCanaries({
    canaries: (projectId) => canaryNeedles(key, projectId),
    blocked: (projectId) => blocked(services, projectId),
    tripped: (_runnerId, entry) => {
      trip(services, {
        projectId: entry.projectId,
        source: 'egress',
        seenIn: entry.canary ?? 'tunnel',
        host: entry.host === '' ? null : entry.host,
        sessionId: null,
        sandboxId: entry.sandboxId === '' ? null : entry.sandboxId,
      }).catch((error: unknown) => {
        services.log.error({ err: error, projectId: entry.projectId }, 'canary: a trip could not be recorded');
      });
    },
  });
  if (sandboxes !== undefined) {
    useTripSandboxes(services, {
      stop: async (projectId) => {
        await sandboxes.stopProject(projectId);
      },
    });
  }
  return () => {
    setModelRequestGuard(key, null);
    sandboxes?.useCanaries(null);
    useTripSandboxes(services, null);
  };
}
