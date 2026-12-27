/**
 * Running a contribution: start the plugin's headless frame if it is not running (the plugin host mounts it), then
 * invoke the declared handler through its bridge. Failures are the caller's to show (`useRunContribution` shows a
 * toast naming the plugin).
 */
import { useCallback } from 'react';
import { t } from '../../copy/index.ts';
import { useToast, type PluginInvocationPoint } from '@cuckcode/ui';
import { connectionFor } from './store.ts';

/** Invokes one declared handler of one plugin; resolves with its (plain JSON) result. */
export async function invokePlugin(
  pluginId: string,
  point: PluginInvocationPoint,
  id: string,
  payload: unknown,
): Promise<unknown> {
  const connection = await connectionFor(pluginId);
  return connection.invoke(point, id, payload);
}

/** What a contribution needs to be run: its plugin, its id, and the plugin's name for a failure notice. */
export interface RunnableContribution {
  readonly pluginId: string;
  readonly pluginName: string;
  readonly id: string;
}

/** Runs a contribution and tells the person when it failed (the plugin's own notice says when it worked). */
export function useRunContribution(): (
  contribution: RunnableContribution,
  point: PluginInvocationPoint,
  payload?: unknown,
) => void {
  const toast = useToast();
  return useCallback(
    (contribution, point, payload = {}) => {
      invokePlugin(contribution.pluginId, point, contribution.id, payload).catch(() => {
        toast.show({ title: t('plugins.failed', { plugin: contribution.pluginName }), tone: 'danger' });
      });
    },
    [toast],
  );
}
