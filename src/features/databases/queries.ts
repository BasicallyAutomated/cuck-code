/**
 * The Databases tab's server state: the organisation's databases and deployments, one database's tables, a page of a
 * table's rows, and the projects and choices its forms offer. Light on purpose (no React, no copy): the manifest's
 * `prefetch` reads it.
 */
import { queryOptions } from '@tanstack/react-query';
import type { DatabaseRowsQuery, Id } from '../../api/contract/index.ts';
import type { ApiClient } from '../../api/index.ts';

/** Every key starts with the feature id. */
export const DATABASES_KEYS = {
  all: ['databases'] as const,
  list: ['databases', 'list'] as const,
  deployments: ['databases', 'deployments'] as const,
  tables: (databaseId: Id) => ['databases', 'tables', databaseId] as const,
  rows: (databaseId: Id, query: DatabaseRowsQuery) => ['databases', 'rows', databaseId, query] as const,
  credentials: ['databases', 'credentials'] as const,
  machines: ['databases', 'machines'] as const,
} as const;

/** GET /v1/databases: what the tab opens on. */
export function databasesQuery(api: ApiClient) {
  return queryOptions({ queryKey: DATABASES_KEYS.list, queryFn: ({ signal }) => api.listLinkedDatabases({ signal }) });
}

export function deploymentsQuery(api: ApiClient) {
  return queryOptions({
    queryKey: DATABASES_KEYS.deployments,
    queryFn: ({ signal }) => api.listLinkedDeployments({ signal }),
  });
}

export function tablesQuery(api: ApiClient, databaseId: Id) {
  return queryOptions({
    queryKey: DATABASES_KEYS.tables(databaseId),
    queryFn: ({ signal }) => api.listDatabaseTables(databaseId, { signal }),
  });
}

export function rowsQuery(api: ApiClient, databaseId: Id, query: DatabaseRowsQuery) {
  return queryOptions({
    queryKey: DATABASES_KEYS.rows(databaseId, query),
    queryFn: ({ signal }) => api.listDatabaseRows(databaseId, query, { signal }),
    // Paging keeps the last page on screen until the next one arrives.
    placeholderData: (previous) => previous,
  });
}

/** The person's credentials (a PostgreSQL database names one): names only are shown. */
export function credentialsQuery(api: ApiClient) {
  return queryOptions({
    queryKey: DATABASES_KEYS.credentials,
    queryFn: ({ signal }) => api.listCredentials({ signal }),
  });
}

/** The paired machines (a PostgreSQL database's psql runs on one). */
export function machinesQuery(api: ApiClient) {
  return queryOptions({ queryKey: DATABASES_KEYS.machines, queryFn: ({ signal }) => api.listMachines({ signal }) });
}
