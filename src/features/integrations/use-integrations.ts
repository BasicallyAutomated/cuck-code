/**
 * The Integrations tab's mutations: install (after consent), configure, uninstall, and a plugin on/off. Each writes the
 * server's answer into the caches it touches (the directory lists, the integration, the installed plugins) and says
 * what failed in a toast with the error code's catalog text.
 */
import { useMutation, useQueryClient, type QueryClient } from '@tanstack/react-query';
import type {
  ApiErrorCode,
  InstalledPlugin,
  InstalledPluginList,
  Integration,
  IntegrationList,
} from '../../api/contract/index.ts';
import type { ApiClient } from '../../api/index.ts';
import { PLUGIN_KEYS } from '../../app/plugins/index.ts';
import { useServices } from '../../app/services.ts';
import { toApiErrorBody } from '../../app/shell/index.ts';
import { t, type PlainCopyKey } from '../../copy/index.ts';
import { useToast } from '@cuckcode/ui';
import { INTEGRATIONS_KEYS } from './queries.ts';

const errorCopyKey = (code: ApiErrorCode): `errors.code.${ApiErrorCode}` => `errors.code.${code}`;

/** Writes a changed integration into every cached directory list and its own query. */
export function writeIntegration(client: QueryClient, integration: Integration): void {
  client.setQueryData(INTEGRATIONS_KEYS.integration(integration.id), integration);
  client.setQueriesData<IntegrationList>({ queryKey: INTEGRATIONS_KEYS.directories }, (data) =>
    data === undefined
      ? data
      : {
          integrations: data.integrations.map((entry) => (entry.id === integration.id ? integration : entry)),
        },
  );
  // A plugin integration installs or removes a plugin: the runtime asks again.
  if (integration.kind === 'plugin') void client.invalidateQueries({ queryKey: PLUGIN_KEYS.installed });
}

export function writePlugin(client: QueryClient, plugin: InstalledPlugin): void {
  client.setQueryData<InstalledPluginList>(PLUGIN_KEYS.installed, (data) =>
    data === undefined ? data : { plugins: data.plugins.map((entry) => (entry.id === plugin.id ? plugin : entry)) },
  );
}

export interface IntegrationMutationOptions<V, R> {
  readonly run: (api: ApiClient, variables: V) => Promise<R>;
  readonly onSuccess?: (result: R, variables: V, client: QueryClient) => void;
  readonly failureTitle?: PlainCopyKey;
}

export function useIntegrationMutation<V, R>({ run, onSuccess, failureTitle }: IntegrationMutationOptions<V, R>) {
  const { api } = useServices();
  const client = useQueryClient();
  const toast = useToast();
  return useMutation({
    mutationFn: (variables: V) => run(api, variables),
    onSuccess: (result, variables) => {
      onSuccess?.(result, variables, client);
    },
    onError: (error) => {
      toast.show({
        title: t(failureTitle ?? 'integrations.common.saveFailed'),
        description: t(errorCopyKey(toApiErrorBody(error).code)),
        tone: 'danger',
      });
    },
  });
}
