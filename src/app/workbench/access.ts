/**
 * Who may open the Lab: the one local person, always (L.11 removed the organisations' `lab.access` permission and the
 * `workbench.access` switch that asked for it). The states stay so the Lab's host keeps one shape.
 */

/** The Lab's answer: open, closed to this role, or still asking (with a retry after a failure). */
export type WorkbenchAccess =
  | { readonly status: 'allowed' }
  | { readonly status: 'denied' }
  | { readonly status: 'pending' }
  | { readonly status: 'error'; readonly error: unknown; readonly retry: () => void };

const ALLOWED: WorkbenchAccess = { status: 'allowed' };

/** Whether the Lab opens: always. */
export function useWorkbenchAccess(): WorkbenchAccess {
  return ALLOWED;
}
