/**
 * The Databases tab's URL params, light on purpose (dependency-free), so the manifest and the e2e spec can read them.
 * `pnpm feature:remove databases` deletes it.
 */

/** The current view (`/databases?view=deployments`); absent = databases. */
export const DATABASES_VIEW_PARAM = 'view';

/** One database's page (`/databases?database=<id>`): its facts, tables, rows and query box. */
export const DATABASE_PARAM = 'database';

export const DATABASES_VIEW_IDS = ['databases', 'deployments'] as const;

export type DatabasesViewId = (typeof DATABASES_VIEW_IDS)[number];

export const isDatabasesViewId = (value: string | null): value is DatabasesViewId =>
  DATABASES_VIEW_IDS.some((id) => id === value);
