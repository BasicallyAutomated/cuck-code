/**
 * Credentials' server state (Settings › Credentials): the person's list (names, rules, masks; never a value) with the
 * linked AutoHUB's shared ones, and every write. A write that sends a value sends it once; nothing reads it back. A
 * refusal is a toast; every list change refetches the list.
 */
import { queryOptions, useMutation, useQueryClient } from '@tanstack/react-query';
import type {
  CreateCredentialRequest,
  CredentialRules,
  LinkHubCredentialRequest,
} from '../../../../api/contract/index.ts';
import type { ApiClient } from '../../../../api/index.ts';
import { useServices } from '../../../../app/services.ts';
import { toApiErrorBody } from '../../../../app/shell/index.ts';
import { t } from '../../../../copy/index.ts';
import { useToast } from '@cuckcode/ui';
import { CODE_QUERY_KEY } from '../../queries.ts';

export const CREDENTIALS_KEY = [...CODE_QUERY_KEY, 'credentials'] as const;
const usesKey = (credentialId: string) => [...CREDENTIALS_KEY, 'uses', credentialId] as const;

export const credentialsQuery = (api: ApiClient) =>
  queryOptions({ queryKey: CREDENTIALS_KEY, queryFn: ({ signal }) => api.listCredentials({ signal }) });

export const credentialUsesQuery = (api: ApiClient, credentialId: string) =>
  queryOptions({
    queryKey: usesKey(credentialId),
    queryFn: ({ signal }) => api.listCredentialUses(credentialId, { signal }),
  });

function useWrite<A, R>(
  run: (api: ApiClient, args: A) => Promise<R>,
  failure: 'credentials.failed.save' | 'credentials.failed.delete' | 'credentials.failed.link',
  onDone?: () => void,
) {
  const { api } = useServices();
  const client = useQueryClient();
  const toast = useToast();
  return useMutation({
    mutationFn: (args: A) => run(api, args),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: CREDENTIALS_KEY });
      onDone?.();
    },
    onError: (error: unknown) => {
      toast.show({
        title: t(failure),
        description: t(`errors.code.${toApiErrorBody(error).code}`),
        tone: 'danger',
      });
    },
  });
}

export const useCreateCredential = (onDone: () => void) =>
  useWrite((api, body: CreateCredentialRequest) => api.createCredential(body), 'credentials.failed.save', onDone);

export const useUpdateRules = (onDone: () => void) =>
  useWrite(
    (api, args: { readonly id: string; readonly rules: CredentialRules; readonly description?: string }) =>
      api.updateCredential(args.id, {
        rules: args.rules,
        ...(args.description === undefined ? {} : { description: args.description }),
      }),
    'credentials.failed.save',
    onDone,
  );

export const useReplaceValue = (onDone: () => void) =>
  useWrite(
    (api, args: { readonly id: string; readonly fields: Readonly<Record<string, string>> }) =>
      api.replaceCredentialValue(args.id, { fields: args.fields }),
    'credentials.failed.save',
    onDone,
  );

export const useDeleteCredential = () =>
  useWrite((api, id: string) => api.deleteCredential(id), 'credentials.failed.delete');

export const useLinkHubCredential = () =>
  useWrite((api, body: LinkHubCredentialRequest) => api.linkHubCredential(body), 'credentials.failed.link');
