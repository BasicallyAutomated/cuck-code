/**
 * `/<module>` for a module that is not a tab in this build: sends the request, with its params (an open item, a
 * "new" flag), to wherever the module lives now (src/app/workbench/addresses.ts), replacing the history entry. A
 * bookmark from when the module was a tab keeps working after it moves back to the Lab.
 */
import type { ComponentType } from 'react';
import { Navigate, useLocation } from 'react-router';
import { moduleAddress } from './addresses.ts';
import type { PlacedModule } from './placement.ts';

/** One component per address (owner, module, placement): every load of the route gets the same one. */
const MADE = new Map<string, ComponentType>();

export function workbenchRedirect(placed: PlacedModule): ComponentType {
  const key = `${placed.owner}/${placed.module.id}/${placed.placement}`;
  const known = MADE.get(key);
  if (known !== undefined) return known;
  function WorkbenchRedirect() {
    const { search, hash } = useLocation();
    return <Navigate to={`${moduleAddress(placed, new URLSearchParams(search))}${hash}`} replace />;
  }
  MADE.set(key, WorkbenchRedirect);
  return WorkbenchRedirect;
}
