/**
 * The Integrations tab's server state: the directory (per filter) and one integration. Installed plugins are the
 * plugin runtime's (src/app/plugins/queries.ts), which this tab changes. Light on purpose (no React, no copy).
 */
import { queryOptions } from '@tanstack/react-query';
import type { ApiClient } from '../../api/index.ts';
import type { Id, IntegrationQuery } from '../../api/contract/index.ts';

/** Every key starts with the feature id. */
export const INTEGRATIONS_KEYS = {
  all: ['integrations'] as const,
  directory: (query: IntegrationQuery) => ['integrations', 'directory', query] as const,
  directories: ['integrations', 'directory'] as const,
  integration: (integrationId: Id) => ['integrations', 'one', integrationId] as const,
} as const;

export function directoryQuery(api: ApiClient, query: IntegrationQuery = {}) {
  return queryOptions({
    queryKey: INTEGRATIONS_KEYS.directory(query),
    queryFn: ({ signal }) => api.listIntegrations(query, { signal }),
    // Typing a search keeps the last answer on screen until the next one arrives.
    placeholderData: (previous) => previous,
  });
}

export function integrationQuery(api: ApiClient, integrationId: Id) {
  return queryOptions({
    queryKey: INTEGRATIONS_KEYS.integration(integrationId),
    queryFn: ({ signal }) => api.getIntegration(integrationId, { signal }),
  });
}
