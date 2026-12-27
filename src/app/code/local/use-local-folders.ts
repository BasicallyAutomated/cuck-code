/**
 * React access to local mode's grants (`Platform.localTools`): the granted folders, and granting, revoking and
 * configuring one. Queries and mutations go through TanStack Query (key `LOCAL_FOLDERS_KEY`), so every view of the
 * grants agrees. Null where the platform has no local mode (the web app, mobile).
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { LocalFolder, LocalFolderSettings, PlatformLocalTools } from '../../../platform/index.ts';
import { useServices } from '../../services.ts';

export const LOCAL_FOLDERS_KEY = ['local-mode', 'folders'] as const;

export function useLocalTools(): PlatformLocalTools | null {
  return useServices().platform.localTools ?? null;
}

export function useLocalFolders(tools: PlatformLocalTools | null) {
  return useQuery({
    queryKey: LOCAL_FOLDERS_KEY,
    queryFn: () => (tools ? tools.folders() : Promise.resolve([])),
    enabled: tools !== null,
    staleTime: Number.POSITIVE_INFINITY,
  });
}

/** Replaces (or drops, with `remove`) one project's folder in the cached list. */
function upsert(list: readonly LocalFolder[] | undefined, folder: LocalFolder, remove = false): LocalFolder[] {
  const rest = (list ?? []).filter((entry) => entry.projectId !== folder.projectId);
  return remove ? rest : [...rest, folder];
}

export function useLocalFolderActions(tools: PlatformLocalTools | null) {
  const client = useQueryClient();
  const grant = useMutation({
    mutationFn: async ({
      projectId,
      title,
      testCommand,
    }: {
      readonly projectId: string;
      readonly title: string;
      /** The project's own test command, to start the local one with. */
      readonly testCommand: string | null;
    }) => {
      if (!tools) throw new Error('not-enabled');
      const folder = await tools.grant(projectId, title);
      if (folder?.settings.testCommand !== null || testCommand === null) return folder;
      return tools.configure(projectId, { ...folder.settings, testCommand });
    },
    onSuccess: (folder) => {
      if (folder) client.setQueryData<readonly LocalFolder[]>(LOCAL_FOLDERS_KEY, (list) => upsert(list, folder));
    },
  });
  const revoke = useMutation({
    mutationFn: async (folder: LocalFolder) => {
      if (!tools) throw new Error('not-enabled');
      await tools.revoke(folder.projectId);
      return folder;
    },
    onSuccess: (folder) => {
      client.setQueryData<readonly LocalFolder[]>(LOCAL_FOLDERS_KEY, (list) => upsert(list, folder, true));
    },
  });
  const configure = useMutation({
    mutationFn: async ({
      projectId,
      settings,
    }: {
      readonly projectId: string;
      readonly settings: LocalFolderSettings;
    }) => {
      if (!tools) throw new Error('not-enabled');
      return tools.configure(projectId, settings);
    },
    onSuccess: (folder) => {
      client.setQueryData<readonly LocalFolder[]>(LOCAL_FOLDERS_KEY, (list) => upsert(list, folder));
    },
  });
  return { grant, revoke, configure };
}
