/**
 * The Databases tab's mutations: add, change, link and remove a database or a deployment, propose a row change, ask
 * for a restart or a stop. Each writes the server's answer into the lists it touches (never optimistic) and says what
 * failed in a toast with the error code's catalog text.
 */
import { useMutation, useQueryClient, type QueryClient } from '@tanstack/react-query';
import type {
  ApiErrorCode,
  Id,
  LinkedDatabase,
  LinkedDatabaseList,
  LinkedDeployment,
  LinkedDeploymentList,
} from '../../api/contract/index.ts';
import type { ApiClient } from '../../api/index.ts';
import { useServices } from '../../app/services.ts';
import { toApiErrorBody } from '../../app/shell/index.ts';
import { t, type PlainCopyKey } from '../../copy/index.ts';
import { useToast } from '@cuckcode/ui';
import { linkChanges } from './logic.ts';
import { DATABASES_KEYS } from './queries.ts';

const errorCopyKey = (code: ApiErrorCode): `errors.code.${ApiErrorCode}` => `errors.code.${code}`;

/** Writes a changed (or new) database into the cached list. */
export function writeDatabase(client: QueryClient, database: LinkedDatabase): void {
  client.setQueryData<LinkedDatabaseList>(DATABASES_KEYS.list, (data) => {
    if (data === undefined) return data;
    const found = data.databases.some((entry) => entry.id === database.id);
    return {
      databases: found
        ? data.databases.map((entry) => (entry.id === database.id ? database : entry))
        : [...data.databases, database],
    };
  });
}

export function dropDatabase(client: QueryClient, databaseId: Id): void {
  client.setQueryData<LinkedDatabaseList>(DATABASES_KEYS.list, (data) =>
    data === undefined ? data : { databases: data.databases.filter((entry) => entry.id !== databaseId) },
  );
}

/** Writes a changed (or new) deployment into the cached list, and marks its target as listed. */
export function writeDeployment(client: QueryClient, deployment: LinkedDeployment): void {
  client.setQueryData<LinkedDeploymentList>(DATABASES_KEYS.deployments, (data) => {
    if (data === undefined) return data;
    const found = data.deployments.some((entry) => entry.id === deployment.id);
    return {
      deployments: found
        ? data.deployments.map((entry) => (entry.id === deployment.id ? deployment : entry))
        : [...data.deployments, deployment],
      targets: data.targets.map((target) => (target.id === deployment.targetId ? { ...target, linked: true } : target)),
    };
  });
}

export function dropDeployment(client: QueryClient, deployment: LinkedDeployment): void {
  client.setQueryData<LinkedDeploymentList>(DATABASES_KEYS.deployments, (data) =>
    data === undefined
      ? data
      : {
          deployments: data.deployments.filter((entry) => entry.id !== deployment.id),
          targets: data.targets.map((target) =>
            target.id === deployment.targetId ? { ...target, linked: false } : target,
          ),
        },
  );
}

/**
 * Links and unlinks a database's or a deployment's projects one call at a time (the contract has one per link) and
 * answers the last state the server sent (`current` when nothing changed).
 */
export async function applyProjectLinks<T extends { readonly id: Id; readonly projectIds: readonly Id[] }>(
  current: T,
  wanted: readonly Id[],
  link: (id: Id, projectId: Id) => Promise<T>,
  unlink: (id: Id, projectId: Id) => Promise<T>,
): Promise<T> {
  const changes = linkChanges(current.projectIds, wanted);
  let latest = current;
  for (const projectId of changes.unlink) latest = await unlink(current.id, projectId);
  for (const projectId of changes.link) latest = await link(current.id, projectId);
  return latest;
}

export interface DatabasesMutationOptions<V, R> {
  readonly run: (api: ApiClient, variables: V) => Promise<R>;
  readonly onSuccess?: (result: R, variables: V, client: QueryClient) => void;
  readonly failureTitle: PlainCopyKey;
}

export function useDatabasesMutation<V, R>({ run, onSuccess, failureTitle }: DatabasesMutationOptions<V, R>) {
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
        title: t(failureTitle),
        description: t(errorCopyKey(toApiErrorBody(error).code)),
        tone: 'danger',
      });
    },
  });
}
