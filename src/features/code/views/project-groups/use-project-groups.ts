/**
 * The projects home's folders and pins (src/api/contract/code-home.ts): the folders query, and every change to them.
 *  - A move (a drag, or Move to folder…) shows at once: the cached folders change before the server answers, go back
 *    if it refuses (a toast says so), and take the server's answer when it comes. A move's toast offers Undo.
 *  - Create, rename and delete answer the server's folders; a delete puts the folder's projects back at the top
 *    level, so nothing else changes.
 *  - Pins: a project's and a folder's go through `setCodePin`, a session's through `updateCodeSession` (where it
 *    always was); each re-reads the pins (and a folder's pin the folders, which carry it).
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';
import type {
  CodePinTargetKind,
  CodeProjectGroup,
  CodeProjectGroupList,
  CreateCodeProjectGroupRequest,
} from '../../../../api/contract/index.ts';
import { useServices } from '../../../../app/services.ts';
import { toApiErrorBody } from '../../../../app/shell/index.ts';
import { useCopy, type CopyText } from '../../../../copy/index.ts';
import { useToast } from '@cuckcode/ui';
import { withPlacement } from './layout.ts';
import { PINS_QUERY_KEY, PROJECT_GROUPS_QUERY_KEY, projectGroupsQuery } from './queries.ts';

/** What a move names in its toast: the project, and where it was and goes (null: the top level). */
export interface MoveRequest {
  readonly projectId: string;
  readonly projectName: string;
  readonly to: CodeProjectGroup | null;
  readonly from: CodeProjectGroup | null;
}

export function useProjectGroups() {
  const t = useCopy();
  const toast = useToast();
  const { api } = useServices();
  const client = useQueryClient();
  const groups = useQuery(projectGroupsQuery(api));
  const failed = useCallback(
    (title: CopyText, error: unknown) => {
      const code = toApiErrorBody(error).code;
      toast.show({
        title,
        description: code === 'conflict' ? t('code.folders.nameTaken') : t(`errors.code.${code}`),
        tone: 'danger',
      });
    },
    [t, toast],
  );
  const answer = (list: CodeProjectGroupList): void => {
    client.setQueryData(PROJECT_GROUPS_QUERY_KEY, list);
    void client.invalidateQueries({ queryKey: PINS_QUERY_KEY });
  };

  const place = useMutation({
    mutationFn: (move: MoveRequest) => api.placeCodeProject(move.projectId, { groupId: move.to?.id ?? null }),
    onMutate: async (move) => {
      await client.cancelQueries({ queryKey: PROJECT_GROUPS_QUERY_KEY });
      const before = client.getQueryData<CodeProjectGroupList>(PROJECT_GROUPS_QUERY_KEY);
      if (before !== undefined) {
        client.setQueryData<CodeProjectGroupList>(PROJECT_GROUPS_QUERY_KEY, {
          groups: withPlacement(before.groups, move.projectId, move.to?.id ?? null),
        });
      }
      return { before };
    },
    onError: (error, _move, context) => {
      if (context?.before !== undefined) client.setQueryData(PROJECT_GROUPS_QUERY_KEY, context.before);
      failed(t('code.folders.move.failed'), error);
    },
    onSuccess: answer,
  });

  /** Moves a project (optimistically), then says so with an Undo that moves it back. */
  const move = useCallback(
    (request: MoveRequest, options: { readonly undoable?: boolean } = {}) => {
      if ((request.to?.id ?? null) === (request.from?.id ?? null)) return;
      place.mutate(request, {
        onSuccess: () => {
          const title =
            request.to === null
              ? t('code.folders.move.movedOut', { name: request.projectName, folder: request.from?.name ?? '' })
              : t('code.folders.move.moved', { name: request.projectName, folder: request.to.name });
          toast.show({
            title,
            tone: 'success',
            ...(options.undoable === false
              ? {}
              : {
                  action: {
                    label: t('code.folders.move.undo'),
                    onClick: () => {
                      place.mutate({ ...request, to: request.from, from: request.to });
                    },
                  },
                }),
          });
        },
      });
    },
    [place, t, toast],
  );

  const create = useMutation({
    mutationFn: (body: CreateCodeProjectGroupRequest) => api.createCodeProjectGroup(body),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: PROJECT_GROUPS_QUERY_KEY });
    },
  });

  const rename = useMutation({
    mutationFn: ({ groupId, name }: { readonly groupId: string; readonly name: string }) =>
      api.updateCodeProjectGroup(groupId, { name }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: PROJECT_GROUPS_QUERY_KEY });
      void client.invalidateQueries({ queryKey: PINS_QUERY_KEY });
    },
  });

  const remove = useMutation({
    mutationFn: (group: CodeProjectGroup) => api.deleteCodeProjectGroup(group.id),
    onSuccess: (list, group) => {
      answer(list);
      toast.show({ title: t('code.folders.deleteDialog.deleted', { name: group.name }), tone: 'success' });
    },
    onError: (error) => {
      failed(t('code.folders.deleteDialog.failed'), error);
    },
  });

  const pin = useMutation({
    mutationFn: ({ kind, targetId, pinned }: { kind: CodePinTargetKind; targetId: string; pinned: boolean }) =>
      api.setCodePin({ kind, targetId, pinned }),
    onSuccess: (_state, { kind }) => {
      void client.invalidateQueries({ queryKey: PINS_QUERY_KEY });
      if (kind === 'group') void client.invalidateQueries({ queryKey: PROJECT_GROUPS_QUERY_KEY });
    },
    onError: (error) => {
      failed(t('code.pinned.failed'), error);
    },
  });

  return { groups, move, moving: place.isPending, create, rename, remove, pin, failed };
}
