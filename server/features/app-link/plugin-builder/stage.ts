/**
 * P.12, the app's half: hand the hub the plugin this project's session built. The hub's door is
 * `POST /app/plugin-builder/stage` (the hub plugin's src/server/plugin-builder/routes.ts): one signed request whose
 * body is `{ package: <base64> }`, at most 8 MiB of package (so it is NOT a chunked transfer: the hub's route takes no
 * transfer id). The answer is STAGED (pending; a platform admin reviews it at the hub), a refusal named by its gap
 * and carrying the hub's own validation errors, or the app being offline. This code has no path to apply anything.
 */
import {
  APP_LINK_PLUGIN_STAGE_MAX_BYTES,
  AppLinkError,
  APP_LINK_MOVE_PATHS,
  type AppLinkPluginStageAnswer,
} from '../../../../packages/sdk/src/hub/app-link/index.ts';
import type { AppLinkPluginStaged } from '../../../../src/api/contract/index.ts';
import type { AppServices } from '../../../core/module.ts';
import { localPrincipal } from '../../auth/local.ts';
import { openForCode } from '../../code/workspace.ts';
import { loadLink } from '../repo.ts';
import { appLinkSeams } from '../seams.ts';
import { moveClientOf } from '../transfers/client.ts';
import { findPluginPackages, PackageRefusal, readPluginPackage } from './find.ts';
import { pluginStageSeams } from './seams.ts';

/** The project's packed plugins (read access to the project). */
export async function listPluginPackages(services: AppServices, projectId: string) {
  const principal = await localPrincipal(services.db, services.now());
  const project = await openForCode(services.db, services, principal, projectId, 'read');
  return { projectId, packages: await findPluginPackages(project.dir) };
}

/**
 * Stages one of the project's packages. `confirmed` is the person's yes (the dialog's confirmation, or the agent
 * tool's approved call): without it nothing is read or sent.
 */
export async function stagePluginPackage(
  services: AppServices,
  projectId: string,
  relative: string,
  confirmed: boolean,
): Promise<AppLinkPluginStaged> {
  const base = { projectId, path: relative } as const;
  const refused = (code: string, why: string, errors: readonly string[] = []): AppLinkPluginStaged => ({
    state: 'refused',
    ...base,
    code,
    why,
    errors,
  });
  if (!confirmed && pluginStageSeams.askFirst())
    return refused('not-confirmed', 'Staging asks first: nothing was sent.');
  const principal = await localPrincipal(services.db, services.now());
  const project = await openForCode(services.db, services, principal, projectId, 'read');
  let bytes: Uint8Array;
  try {
    bytes = await readPluginPackage(project.dir, relative);
  } catch (error) {
    if (error instanceof PackageRefusal) return refused(error.code, error.message);
    throw error;
  }
  if (bytes.byteLength > APP_LINK_PLUGIN_STAGE_MAX_BYTES)
    return refused('too-large', 'A package over 8 MiB goes through Admin › Platform › Plugins’ own upload at the hub.');
  const moves = await moveClientOf(services);
  if (moves === null) return { state: 'app-offline', ...base, why: 'This app is not linked to a hub.' };
  try {
    const answer = pluginStageSeams.signRequests()
      ? await moves.stagePlugin(bytes)
      : await unsignedStage(services, bytes);
    return outcomeOf(base, answer);
  } catch (error) {
    if (error instanceof AppLinkError) {
      if (error.code === 'app-offline') return { state: 'app-offline', ...base, why: error.message };
      return refused(error.code, error.message);
    }
    return { state: 'app-offline', ...base, why: 'The hub could not be reached.' };
  }
}

function outcomeOf(
  base: { readonly projectId: string; readonly path: string },
  answer: AppLinkPluginStageAnswer,
): AppLinkPluginStaged {
  if (answer.ok)
    return {
      state: 'staged',
      ...base,
      pluginId: answer.pluginId,
      version: answer.version,
      action: answer.action,
      warnings: answer.warnings,
      next: answer.next,
    };
  return { state: 'refused', ...base, code: answer.gap, why: answer.why, errors: answer.errors ?? [] };
}

/** The mutant's request: the same body with none of the signing headers. Never reached while the rule holds. */
async function unsignedStage(services: AppServices, bytes: Uint8Array): Promise<AppLinkPluginStageAnswer> {
  const link = await loadLink(services.db);
  if (link === undefined) throw new AppLinkError(503, 'app-offline', 'not linked');
  const response = await appLinkSeams.fetch(`${link.hub_url.replace(/\/+$/, '')}${APP_LINK_MOVE_PATHS.pluginStage}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ package: Buffer.from(bytes).toString('base64') }),
  });
  const parsed = (await response.json().catch(() => null)) as { error?: { code?: string; message?: string } } | null;
  if (!response.ok && parsed?.error !== undefined)
    throw new AppLinkError(response.status, parsed.error.code ?? 'unauthorized', parsed.error.message ?? 'refused');
  return parsed as unknown as AppLinkPluginStageAnswer;
}
