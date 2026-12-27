/** The project folder section's data: the board (polled, so a write outside shows as it happens) and its actions. */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { MoveProjectFolderStrayRequest, ProjectFolderBoard } from '../../../../api/contract/index.ts';
import { useServices } from '../../../../app/services.ts';
import { CODE_QUERY_KEY } from '../../queries.ts';

export const folderBoardKey = (projectId: string) => [...CODE_QUERY_KEY, 'project-folder', projectId] as const;

/**
 * How often the board is read again while it is shown: a session's writes outside appear within this. It is also
 * read at once whenever its panel is shown again.
 */
export const BOARD_REFRESH_MS = 15_000;

export function useFolderBoard(projectId: string) {
  const { api } = useServices();
  return useQuery({
    queryKey: folderBoardKey(projectId),
    queryFn: ({ signal }) => api.getProjectFolderBoard(projectId, { signal }),
    refetchInterval: BOARD_REFRESH_MS,
    refetchOnMount: 'always',
  });
}

export function useFolderActions(projectId: string) {
  const { api } = useServices();
  const client = useQueryClient();
  const keep = (board: ProjectFolderBoard) => {
    client.setQueryData(folderBoardKey(projectId), board);
  };
  return {
    move: useMutation({
      mutationFn: (input: { readonly strayId: string; readonly body: MoveProjectFolderStrayRequest }) =>
        api.moveProjectFolderStray(projectId, input.strayId, input.body),
      onSuccess: keep,
    }),
    remove: useMutation({
      mutationFn: (strayId: string) => api.deleteProjectFolderStray(projectId, strayId),
      onSuccess: keep,
    }),
    rename: useMutation({
      mutationFn: (name: string) => api.renameProjectFolder(projectId, { name }),
      onSuccess: keep,
    }),
    outside: useMutation({
      mutationFn: (input: { readonly userId: string; readonly allowed: boolean }) =>
        api.setProjectOutsideWriter(projectId, input.userId, { allowed: input.allowed }),
      onSuccess: keep,
    }),
  };
}
