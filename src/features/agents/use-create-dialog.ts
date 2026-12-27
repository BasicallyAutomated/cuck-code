/**
 * The open state of a view's "new" dialog, kept in the URL (`?new`) like the detail overlays: the palette's "Start a
 * background run" and "Add a connector" link straight to it, and a reload reopens it. Opening and closing replace
 * the entry, so Back leaves the view rather than stepping through the dialog.
 */
import { useCallback } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router';
import { AGENTS_NEW_PARAM } from './params.ts';
import { useUpdateSearchParams } from '../../app/url-search.ts';

export function useCreateDialog(): readonly [boolean, (open: boolean) => void] {
  const [params] = useSearchParams();
  const setParams = useUpdateSearchParams();
  const open = params.has(AGENTS_NEW_PARAM);
  const setOpen = useCallback(
    (next: boolean) => {
      setParams(
        (current) => {
          const updated = new URLSearchParams(current);
          if (next) updated.set(AGENTS_NEW_PARAM, '');
          else updated.delete(AGENTS_NEW_PARAM);
          return updated;
        },
        { replace: true },
      );
    },
    [setParams],
  );
  return [open, setOpen] as const;
}

/**
 * After a create: closes the "new" dialog and opens the new thing's detail overlay (`?<param>=<id>`) in ONE
 * navigation (a push, so Back or Close returns to the list).
 */
export function useOpenCreated(param: string): (id: string) => void {
  const location = useLocation();
  const navigate = useNavigate();
  return useCallback(
    (id: string) => {
      const search = new URLSearchParams(location.search);
      search.delete(AGENTS_NEW_PARAM);
      search.set(param, id);
      void navigate({ pathname: location.pathname, search: `?${search.toString()}`, hash: location.hash });
    },
    [location, navigate, param],
  );
}
