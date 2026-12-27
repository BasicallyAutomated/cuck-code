/**
 * Test matrices (A4.5) for the view: the project's matrix runs (read again every 2 s while one runs), one cell's
 * image as a blob: URL (CSP keeps img-src to self and blob:, ../../../../app/media/blob-urls.ts), and Accept.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { MatrixImageKind, MatrixRun, MatrixRunsList } from '../../../../api/contract/index.ts';
import { useBlobUrl } from '../../../../app/media/blob-urls.ts';
import { useServices } from '../../../../app/services.ts';
import { CODE_QUERY_KEY } from '../../queries.ts';
import { LIVE_INTERVAL_MS } from './use-runs.ts';

export const matricesKey = (projectId: string) => [...CODE_QUERY_KEY, 'matrices', projectId] as const;

export const isMatrixLive = (run: MatrixRun): boolean => run.state === 'running';

export function useMatrices(projectId: string) {
  const { api } = useServices();
  return useQuery({
    queryKey: matricesKey(projectId),
    queryFn: ({ signal }) => api.listMatrices(projectId, { signal }),
    refetchInterval: (query) => ((query.state.data?.matrices ?? []).some(isMatrixLive) ? LIVE_INTERVAL_MS : false),
  });
}

/** One cell's image as a blob: URL (undefined while it loads, or when there is none). */
export function useMatrixImage(matrixId: string, cellId: string, kind: MatrixImageKind, present: boolean) {
  const { api } = useServices();
  return useBlobUrl(
    [...CODE_QUERY_KEY, 'matrix-image', matrixId, cellId],
    present ? kind : null,
    async (which, options) => {
      const image = await api.getMatrixImage(matrixId, cellId, which as MatrixImageKind, options);
      const bytes = Uint8Array.from(atob(image.pngBase64), (char) => char.charCodeAt(0));
      return new Blob([bytes], { type: 'image/png' });
    },
  );
}

export function useAcceptCell(projectId: string) {
  const { api } = useServices();
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ matrixId, cellId }: { readonly matrixId: string; readonly cellId: string }) =>
      api.acceptMatrixCell(matrixId, cellId),
    onSuccess: (run) => {
      client.setQueryData<MatrixRunsList>(matricesKey(projectId), (list) =>
        list === undefined ? list : { matrices: list.matrices.map((item) => (item.id === run.id ? run : item)) },
      );
    },
  });
}
