import { CODE_QUERY_KEY } from '../../queries.ts';

/** The Shared files panel's query key (one project's shared files). */
export const sharedFilesKey = (projectId: string) => [...CODE_QUERY_KEY, 'shared-files', projectId] as const;
