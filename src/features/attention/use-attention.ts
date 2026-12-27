/** The attention page's changes: read, dismiss, answer a question, brief settings. Each refreshes what it changed. */
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type {
  AnswerAttentionQuestionRequest,
  BriefPreferences,
  MarkAttentionReadRequest,
} from '../../api/contract/index.ts';
import { useMutationErrorToast } from '../../app/mutation-toast.ts';
import { useServices } from '../../app/services.ts';
import { t } from '../../copy/index.ts';
import { ATTENTION_KEY } from './keys.ts';

export function useAttentionActions() {
  const { api } = useServices();
  const queryClient = useQueryClient();
  const failed = useMutationErrorToast();
  const refresh = () => queryClient.invalidateQueries({ queryKey: ATTENTION_KEY });

  const markRead = useMutation({
    mutationFn: (request: MarkAttentionReadRequest) => api.markAttentionRead(request),
    onSuccess: refresh,
    onError: failed(t('attention.errors.read')),
  });
  const dismiss = useMutation({
    mutationFn: (itemId: string) => api.dismissAttention(itemId),
    onSuccess: refresh,
    onError: failed(t('attention.errors.dismiss')),
  });
  const answer = useMutation({
    mutationFn: (input: {
      readonly batchId: string;
      readonly questionId: string;
      readonly body: AnswerAttentionQuestionRequest;
    }) => api.answerAttentionQuestion(input.batchId, input.questionId, input.body),
    onSuccess: refresh,
    onError: failed(t('attention.errors.answer')),
  });
  const savePreferences = useMutation({
    mutationFn: (preferences: BriefPreferences) => api.updateBriefPreferences(preferences),
    onSuccess: refresh,
    onError: failed(t('attention.errors.preferences')),
  });
  return { markRead, dismiss, answer, savePreferences };
}
