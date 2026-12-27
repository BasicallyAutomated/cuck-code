/** The reviewer findings' requests (A5.48): the project's findings, and one decision on a finding; which wait. */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  CODE_REVIEW_DECIDABLE,
  type CodeReviewDecision,
  type CodeReviewFinding,
  type CodeReviewFindings,
} from '../../../../../api/contract/index.ts';
import { useServices } from '../../../../../app/services.ts';
import { useWorkspace } from '../../../state/workspace.ts';

/** A finding that waits for the person: one the reviewer stood behind, not decided yet. */
export const isOpen = (finding: CodeReviewFinding): boolean =>
  CODE_REVIEW_DECIDABLE.includes(finding.fate) && finding.decision === null;

export function useReviewFindings() {
  const { api } = useServices();
  const { project, keys } = useWorkspace();
  return useQuery({
    queryKey: [...keys.root, 'review-findings'] as const,
    queryFn: ({ signal }) => api.listCodeReviewFindings(project.id, { signal }),
  });
}

export function useDecideFinding() {
  const { api } = useServices();
  const { project, keys } = useWorkspace();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { readonly findingId: string; readonly decision: CodeReviewDecision }) =>
      api.decideCodeReviewFinding(project.id, input.findingId, { decision: input.decision }),
    onSuccess: (view: CodeReviewFindings) => {
      queryClient.setQueryData([...keys.root, 'review-findings'], view);
    },
  });
}
