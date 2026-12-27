/**
 * Delete project (the project's settings, and each row's actions on the project list): first asks the server what
 * deleting it would do (`getCodeProjectDeletion`), then
 *
 *   - refuses in a toast when the person may not, or while a session runs (naming the person's own),
 *   - else asks for the project's name typed out (the `destructive-typed` modal), saying what goes: its sessions and
 *     checkpoints, its terminals, its folder when it is in the app's projects folder (or that its files stay where
 *     they are), its desktop folder grant (the files stay; the grant goes), and its hub job (unlinked first),
 *   - then deletes it (`deleteCodeProject`), forgets its cached views and says what happened, including a folder
 *     that could not be removed or a hub that could not be told.
 */
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import type { CodeProjectDeleted, CodeProjectDeletion } from '../../../../api/contract/index.ts';
import { useServices } from '../../../../app/services.ts';
import { formatCount, formatList, pluralForm, toApiErrorBody } from '../../../../app/shell/index.ts';
import { useLocalFolders, useLocalTools } from '../../../../app/code/local/use-local-folders.ts';
import { useCopy } from '../../../../copy/index.ts';
import { useModal, useToast } from '@cuckcode/ui';
import { CODE_PROJECTS_QUERY_KEY, projectQuery, workspaceKey } from '../../queries.ts';

/** The project as the action needs it (a list row's or the open workspace's). */
export interface DeletableProject {
  readonly id: string;
  readonly name: string;
}

export function useDeleteProject(options: { readonly onDeleted?: (projectId: string) => void } = {}) {
  const t = useCopy();
  const toast = useToast();
  const modal = useModal();
  const { api } = useServices();
  const client = useQueryClient();
  const tools = useLocalTools();
  const folders = useLocalFolders(tools);
  const [checking, setChecking] = useState<string | null>(null);

  const remove = useMutation({
    mutationFn: async (project: DeletableProject & { readonly folder: string }): Promise<CodeProjectDeleted> => {
      const deleted = await api.deleteCodeProject(project.id);
      // The desktop app's grant of a folder on this computer: the files stay, the grant goes with the project.
      const grant = folders.data?.find((folder) => folder.projectId === project.id);
      if (tools !== null && grant !== undefined) await tools.revoke(project.id).catch(() => undefined);
      return deleted;
    },
    onSuccess: async (deleted, project) => {
      options.onDeleted?.(project.id);
      client.removeQueries({ queryKey: projectQuery(api, project.id).queryKey });
      client.removeQueries({ queryKey: workspaceKey(project.id, 'server') });
      client.removeQueries({ queryKey: workspaceKey(project.id, 'local') });
      await client.invalidateQueries({ queryKey: CODE_PROJECTS_QUERY_KEY });
      const filesFailed = deleted.files === 'failed';
      const hubFailed = deleted.hub === 'failed';
      const note =
        filesFailed && hubFailed
          ? t('code.deleteProject.filesAndHubFailed', { folder: project.folder })
          : filesFailed
            ? t('code.deleteProject.filesFailed', { folder: project.folder })
            : hubFailed
              ? t('code.deleteProject.hubFailed')
              : deleted.files === 'kept'
                ? t('code.deleteProject.deletedKept', { folder: project.folder })
                : null;
      toast.show({
        title: t('code.deleteProject.deleted', { name: project.name }),
        ...(note === null ? {} : { description: note }),
        tone: filesFailed || hubFailed ? 'warning' : 'success',
      });
    },
    onError: (error) => {
      toast.show({
        title: t('code.deleteProject.failed'),
        description: t(`errors.code.${toApiErrorBody(error).code}`),
        tone: 'danger',
      });
    },
  });

  const describe = (deletion: CodeProjectDeletion): string => {
    const grant = folders.data?.find((folder) => folder.projectId === deletion.projectId);
    return [
      deletion.sessions === 0
        ? t('code.deleteProject.noSessions')
        : t(`code.deleteProject.sessions.${pluralForm(deletion.sessions)}`, { count: formatCount(deletion.sessions) }),
      t('code.deleteProject.terminals'),
      deletion.files === 'removed'
        ? t('code.deleteProject.filesRemoved', { folder: deletion.folder })
        : t('code.deleteProject.filesKept', { folder: deletion.folder }),
      ...(grant === undefined ? [] : [t('code.deleteProject.localFolder', { path: grant.path })]),
      ...(deletion.linkedToHub ? [t('code.deleteProject.hub')] : []),
    ].join(' ');
  };

  const refusal = (deletion: CodeProjectDeletion): boolean => {
    if (!deletion.canDelete) {
      toast.show({
        title: t('code.deleteProject.notAllowed'),
        description: t('code.deleteProject.notAllowedDescription'),
        tone: 'danger',
      });
      return true;
    }
    const { titles, others } = deletion.running;
    if (titles.length === 0 && others === 0) return false;
    const names = [
      ...titles.map((title) => (title.trim() === '' ? t('code.deleteProject.untitled') : `“${title}”`)),
      ...(others === 0 ? [] : [t(`code.deleteProject.others.${pluralForm(others)}`, { count: formatCount(others) })]),
    ];
    toast.show({
      title: t('code.deleteProject.running'),
      description: t('code.deleteProject.runningDescription', { names: formatList(names) }),
      tone: 'warning',
    });
    return true;
  };

  /** Starts the delete of `project` (from a press): check, refuse or confirm, then delete. */
  const start = async (project: DeletableProject): Promise<void> => {
    setChecking(project.id);
    let deletion: CodeProjectDeletion;
    try {
      deletion = await api.getCodeProjectDeletion(project.id);
    } catch (error) {
      toast.show({
        title: t('code.deleteProject.checkFailed'),
        description: t(`errors.code.${toApiErrorBody(error).code}`),
        tone: 'danger',
      });
      return;
    } finally {
      setChecking(null);
    }
    if (refusal(deletion)) return;
    const confirmed = await modal.open('destructive-typed', {
      title: t('code.deleteProject.title', { name: deletion.name }),
      description: t('code.deleteProject.description', { parts: describe(deletion) }),
      phrase: deletion.name,
      fieldLabel: t('code.deleteProject.field', { name: deletion.name }),
      confirmLabel: t('code.deleteProject.confirm'),
    });
    if (confirmed) remove.mutate({ id: deletion.projectId, name: deletion.name, folder: deletion.folder });
  };

  return {
    start: (project: DeletableProject) => {
      void start(project);
    },
    /** The project being checked or deleted now (its action waits), or null. */
    busyId: checking ?? (remove.isPending ? remove.variables.id : null),
  };
}
