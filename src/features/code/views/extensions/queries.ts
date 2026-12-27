/** The Extensions panel's queries: one key per part per project, and a toast for a refused change. */
import { useQueryClient } from '@tanstack/react-query';
import { toApiErrorBody } from '../../../../app/shell/index.ts';
import { useCopy, type CopyText } from '../../../../copy/index.ts';
import { useToast } from '@cuckcode/ui';
import { CODE_QUERY_KEY } from '../../queries.ts';

export type ExtensionPart = 'skills' | 'hooks' | 'library';

export const extensionsKey = (projectId: string, part: ExtensionPart) =>
  [...CODE_QUERY_KEY, 'extensions', part, projectId] as const;

/** Refetches a part, and reports a failure with the server's reason. */
export function useExtensionFeedback(projectId: string, part: ExtensionPart) {
  const t = useCopy();
  const toast = useToast();
  const client = useQueryClient();
  return {
    refresh: () => client.invalidateQueries({ queryKey: extensionsKey(projectId, part) }),
    done: (title: CopyText) => {
      toast.show({ title, tone: 'success' });
    },
    failed: (title: CopyText, error: unknown) => {
      toast.show({ title, description: t(`errors.code.${toApiErrorBody(error).code}`), tone: 'danger' });
    },
  };
}
