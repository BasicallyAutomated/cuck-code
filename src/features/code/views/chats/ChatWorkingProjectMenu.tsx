/**
 * Where a chat with no project works (2026-12-11): the header's "Works in" picker shows the project the
 * chat works in (`CodeSession.workingProject`), or none, and a pick goes to the session (`updateCodeSession
 * { workingProjectId }`, null for none), applying from its next reply: that project's folder and every tool, while the
 * chat stays in the Chat tab. Its agent moves it the same way (`work_in_project`), and the header follows on the next
 * read of the chat. Only on a projectless chat.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { CodeSession } from '../../../../api/contract/index.ts';
import { projectsQuery } from '../../../../app/code/projects.ts';
import { useServices } from '../../../../app/services.ts';
import { toApiErrorBody } from '../../../../app/shell/index.ts';
import { useCopy } from '../../../../copy/index.ts';
import { useToast, type ModelOption } from '@cuckcode/ui';
import { ModelPicker } from '@cuckcode/chat-ui';

/** The picker's value for "no project". */
const NO_PROJECT = 'none';

/** The query key of the session the chat page reads (./ChatPage.tsx). */
const chatKey = (sessionId: string) => ['code', 'chat', sessionId] as const;

export function ChatWorkingProjectMenu({ session }: { readonly session: CodeSession }) {
  const t = useCopy();
  const toast = useToast();
  const { api } = useServices();
  const client = useQueryClient();
  const projects = useQuery(projectsQuery(api));
  const change = useMutation({
    mutationFn: (workingProjectId: string | null) => api.updateCodeSession(session.id, { workingProjectId }),
    onSuccess: (updated) => {
      client.setQueryData(chatKey(session.id), updated);
    },
    onError: (error) => {
      toast.show({
        title: t('chat.workingProject.failed', { reason: t(`errors.code.${toApiErrorBody(error).code}`) }),
        tone: 'danger',
      });
    },
  });
  const working = session.workingProject ?? null;
  const listed = projects.data?.data ?? [];
  const options: ModelOption[] = [
    { id: NO_PROJECT, name: t('chat.workingProject.none'), description: t('chat.workingProject.noneDescription') },
    // A project's name is the person's own words; the one it works in stays listed while the list loads.
    ...(working !== null && !listed.some((project) => project.id === working.id)
      ? [
          {
            id: working.id,
            name: t('chat.workingProject.in', { name: working.name }),
            description: t('chat.workingProject.projectDescription'),
          },
        ]
      : []),
    ...listed.map((project) => ({
      id: project.id,
      // "In tiny-math": the header then says where it works, not only a name.
      name: t('chat.workingProject.in', { name: project.name }),
      description: t('chat.workingProject.projectDescription'),
    })),
  ];
  const value = change.isPending ? (change.variables ?? NO_PROJECT) : (working?.id ?? NO_PROJECT);
  return (
    <ModelPicker
      label={t('chat.workingProject.label')}
      value={value}
      models={options}
      onChange={(next) => {
        if (next !== value) change.mutate(next === NO_PROJECT ? null : next);
      }}
      placement="header"
    />
  );
}
