/**
 * What an agent host gives the plugin-stage tools (packages/agent-runtime/src/tools/plugin-stage) for the person a
 * session runs as. The tools act on the session's own project only; the stage call is the same one the "Stage in
 * AutoHUB" action makes (./stage.ts), and it runs only after the session's gate let the tool through.
 */
import type { PluginStageAccess } from '@cuckcode/agent-runtime/tools';
import { HttpError } from '../../../core/errors.ts';
import type { AppServices } from '../../../core/module.ts';
import { listPluginPackages, stagePluginPackage } from './stage.ts';

export function pluginStageAccessFor(services: AppServices): PluginStageAccess {
  return {
    async packages(projectId) {
      try {
        return (await listPluginPackages(services, projectId)).packages;
      } catch (error) {
        if (error instanceof HttpError) return null;
        throw error;
      }
    },
    async stage(projectId, path) {
      try {
        const answer = await stagePluginPackage(services, projectId, path, true);
        if (answer.state === 'staged')
          return {
            state: 'staged',
            pluginId: answer.pluginId,
            version: answer.version,
            action: answer.action,
            warnings: answer.warnings,
            next: answer.next,
          };
        if (answer.state === 'refused')
          return { state: 'refused', code: answer.code, why: answer.why, errors: answer.errors };
        return { state: 'app-offline', why: answer.why };
      } catch (error) {
        if (error instanceof HttpError) return { state: 'refused', code: error.code, why: error.message, errors: [] };
        throw error;
      }
    },
  };
}
