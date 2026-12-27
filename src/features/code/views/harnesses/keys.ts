/** The harnesses section's query key (A4g.4). */
import { CODE_QUERY_KEY } from '../../queries.ts';

export const harnessesKey = (projectId: string) => [...CODE_QUERY_KEY, 'harnesses', projectId] as const;
