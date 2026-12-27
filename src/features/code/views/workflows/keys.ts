/** The workflows tab's query keys and the tone of each run status (shared by ./WorkflowsView.tsx and ./WorkflowDetail.tsx). */
import type { CodeWorkflowRunStatus } from '../../../../api/contract/index.ts';
import type { Tone } from '@cuckcode/ui';
import { CODE_QUERY_KEY } from '../../queries.ts';

export const workflowsKey = (projectId: string) => [...CODE_QUERY_KEY, 'workflows', projectId] as const;
export const LIBRARY_KEY = [...CODE_QUERY_KEY, 'workflow-library'] as const;

export const RUN_TONE: Record<CodeWorkflowRunStatus, Tone> = {
  done: 'success',
  failed: 'danger',
  refused: 'warning',
  waiting: 'accent',
};
export const librarySearchKey = (q: string, projectId: string) => [...LIBRARY_KEY, 'search', q, projectId] as const;
export const placementKey = (projectId: string) => [...CODE_QUERY_KEY, 'placement-policies', projectId] as const;
export const diffKey = (projectId: string, workflowId: string, version: number) =>
  [...workflowsKey(projectId), workflowId, 'diff', version] as const;
