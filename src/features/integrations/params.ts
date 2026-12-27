/**
 * The Integrations tab's URL params and the ids of its views, light on purpose (dependency-free but for the
 * switchboard), so the manifest and the e2e spec can read them. `pnpm feature:remove integrations` deletes it.
 */
import { CAPABILITIES } from '../../../config/capabilities.ts';

/** The current view (`/integrations?view=plugins`); absent = the first view. */
export const INTEGRATIONS_VIEW_PARAM = 'view';

/** An integration's details (a Sheet): a link or reload reopens it, Back closes it. */
export const INTEGRATION_PARAM = 'integration';

export type IntegrationsViewId = 'directory' | 'plugins';

/** The views the build ships, in tab order; each reads its own switch. */
export const INTEGRATIONS_VIEW_IDS: readonly IntegrationsViewId[] = [
  ...(CAPABILITIES.integrations.directory ? (['directory'] as const) : []),
  ...(CAPABILITIES.plugins.runtime ? (['plugins'] as const) : []),
];

export const isIntegrationsViewId = (
  value: string | null,
  ids: readonly IntegrationsViewId[] = INTEGRATIONS_VIEW_IDS,
): value is IntegrationsViewId => ids.some((id) => id === value);
