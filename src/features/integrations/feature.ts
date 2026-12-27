/**
 * The Integrations tab's manifest: its route (`?view=` picks Directory or Plugins), its tab and its palette commands,
 * each following its switch (`CAPABILITIES.integrations.directory`, `CAPABILITIES.plugins.runtime`). Enable, disable
 * or reorder the tab in config/features.ts.
 */
import { CAPABILITIES } from '../../../config/capabilities.ts';
import { defineFeature, type FeatureCommand } from '../../app/features/manifest.ts';
import { installedPluginsQuery } from '../../app/plugins/queries.ts';
import { paths } from '../../app/route-paths.ts';
import { INTEGRATIONS_VIEW_IDS, INTEGRATIONS_VIEW_PARAM } from './params.ts';
import { directoryQuery } from './queries.ts';

const commands: readonly FeatureCommand[] = [
  ...(CAPABILITIES.integrations.directory
    ? [
        {
          id: 'integrations.browse',
          titleKey: 'integrations.commands.browse',
          icon: 'routeIntegrations',
          keywordsKey: 'integrations.commands.browseKeywords',
          action: { kind: 'navigate', to: paths.route('integrations') },
        } as const,
      ]
    : []),
  ...(CAPABILITIES.plugins.runtime
    ? [
        {
          id: 'integrations.plugins',
          titleKey: 'integrations.commands.plugins',
          icon: 'plugin',
          keywordsKey: 'integrations.commands.pluginsKeywords',
          action: { kind: 'navigate', to: `${paths.route('integrations')}?${INTEGRATIONS_VIEW_PARAM}=plugins` },
        } as const,
      ]
    : []),
];

export const feature = defineFeature({
  id: 'integrations',
  copy: () => import('../../copy/en/integrations.ts'),
  routes: [{ id: 'integrations', titleKey: 'shell.routes.integrations', load: () => import('./route.tsx') }],
  nav: { icon: 'routeIntegrations', titleKey: 'shell.routes.integrations', navPriority: 4, secondary: true },
  commands,
  // The first view's list: what the tab opens on.
  prefetch: ({ queryClient, api }) => {
    const first = INTEGRATIONS_VIEW_IDS[0];
    if (first === 'directory') return queryClient.query(directoryQuery(api));
    if (first === 'plugins') return queryClient.query(installedPluginsQuery(api));
    return Promise.resolve(null);
  },
});
