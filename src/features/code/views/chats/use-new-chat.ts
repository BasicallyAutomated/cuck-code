/**
 * "New chat" on the project picker: starts a projectless chat (`startProjectlessChat`: no project, never a Scratch
 * project) and opens it. A failure is a toast that says why.
 */
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router';
import { useServices } from '../../../../app/services.ts';
import { toApiErrorBody } from '../../../../app/shell/index.ts';
import { useCopy } from '../../../../copy/index.ts';
import { useToast } from '@cuckcode/ui';
import { CHATS_QUERY_KEY } from '../../queries.ts';
import { chatPath } from './paths.ts';

export function useNewChat(): { readonly start: () => void; readonly pending: boolean } {
  const t = useCopy();
  const toast = useToast();
  const { api } = useServices();
  const client = useQueryClient();
  const navigate = useNavigate();
  const start = useMutation({
    mutationFn: () => api.startProjectlessChat({}),
    onSuccess: async (session) => {
      await client.invalidateQueries({ queryKey: CHATS_QUERY_KEY });
      void navigate(chatPath(session.id));
    },
    onError: (error) => {
      toast.show({
        title: t('code.chats.failed'),
        description: t(`errors.code.${toApiErrorBody(error).code}`),
        tone: 'danger',
      });
    },
  });
  return {
    start: () => {
      start.mutate();
    },
    pending: start.isPending,
  };
}
