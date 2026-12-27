/** The data trail's query key (A4b.5): under the code feature's key, so a code-wide invalidation refreshes it. */
import { CODE_QUERY_KEY } from '../../queries.ts';

export const dataTrailKey = (projectId: string) => [...CODE_QUERY_KEY, 'data-trail', projectId] as const;
