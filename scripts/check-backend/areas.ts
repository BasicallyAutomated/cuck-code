/**
 * Areas: the contract's feature fragments (`src/api/contract/<feature>.ts` exports `<area>Api`), so a backend that
 * implements part of the contract can be checked for that part (`--area auth,orgs`). The per-endpoint sweeps
 * (contract, errors, pagination, writes) and the coverage then cover only those areas' endpoints; the session checks
 * (the `auth` group: the launch token refused when wrong or missing, no refresh route) always run, since every area
 * needs the engine to let the kit in.
 */
import * as contract from '../../src/api/contract/index.ts';
import type { EndpointId } from '../../src/api/contract/index.ts';

function areaTable(): ReadonlyMap<string, readonly EndpointId[]> {
  const table = new Map<string, EndpointId[]>();
  for (const [name, value] of Object.entries(contract)) {
    if (!name.endsWith('Api') || typeof value !== 'object' || !('endpoints' in value)) continue;
    table.set(name.slice(0, -'Api'.length), Object.keys((value as { endpoints: object }).endpoints) as EndpointId[]);
  }
  return table;
}

/** Every area and its endpoint ids, by name. */
export const AREAS: ReadonlyMap<string, readonly EndpointId[]> = areaTable();

/** The endpoints of `areas`; throws naming an unknown one. */
export function endpointsOfAreas(areas: readonly string[]): ReadonlySet<EndpointId> {
  const endpoints = new Set<EndpointId>();
  for (const area of areas) {
    const ids = AREAS.get(area);
    if (ids === undefined) throw new Error(`unknown area '${area}' (${[...AREAS.keys()].sort().join(', ')})`);
    for (const id of ids) endpoints.add(id);
  }
  return endpoints;
}
