/** The Choices page's server state: one choice, polled while it is open (its session may be waiting on it). */
import { queryOptions } from '@tanstack/react-query';
import type { ApiClient } from '../../../../api/index.ts';
import { CODE_QUERY_KEY } from '../../queries.ts';

export const choiceKey = (choiceId: string) => [...CODE_QUERY_KEY, 'choice', choiceId] as const;

export function choiceQuery(api: ApiClient, choiceId: string) {
  return queryOptions({
    queryKey: choiceKey(choiceId),
    queryFn: ({ signal }) => api.getChoices(choiceId, { signal }),
  });
}
