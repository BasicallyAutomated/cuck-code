/** Loads one thing for a StateView (loading, error with retry, success), and reloads on `reload()`. */
import { useQuery } from '@tanstack/react-query';
import type { AsyncState } from '@cuckcode/ui';
import { toApiErrorBody } from '../../../../app/shell/index.ts';
import { CODE_QUERY_KEY } from '../../queries.ts';

/** `key` names what is loaded (the session, the filters); a change of it loads again. */
export function useLoaded<T>(key: readonly unknown[], load: () => Promise<T>): [AsyncState<T>, () => void] {
  const query = useQuery({
    queryKey: [...CODE_QUERY_KEY, 'work-together', ...key],
    queryFn: load,
    retry: false,
    gcTime: 0,
  });
  const reload = (): void => {
    void query.refetch();
  };
  if (query.status === 'pending') return [{ status: 'loading' }, reload];
  if (query.status === 'error') return [{ status: 'error', error: toApiErrorBody(query.error), retry: reload }, reload];
  return [{ status: 'success', data: query.data }, reload];
}
