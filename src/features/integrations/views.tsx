/**
 * The Integrations tab's views: id (the `?view=` value; ./params.ts holds the shipped ids in tab order), catalog title,
 * icon and panel, each its own lazy chunk reading its own switch.
 */
import { lazy, type ComponentType, type LazyExoticComponent } from 'react';
import { CAPABILITIES } from '../../../config/capabilities.ts';
import type { PlainCopyKey } from '../../copy/index.ts';
import type { IconName } from '@cuckcode/ui';
import type { IntegrationsViewId } from './params.ts';

export interface IntegrationsViewDef {
  readonly titleKey: PlainCopyKey;
  readonly icon: IconName;
  readonly Panel: LazyExoticComponent<ComponentType>;
}

export const INTEGRATIONS_VIEWS: Partial<Readonly<Record<IntegrationsViewId, IntegrationsViewDef>>> = {
  ...(CAPABILITIES.integrations.directory
    ? {
        directory: {
          titleKey: 'integrations.views.directory',
          icon: 'routeIntegrations',
          Panel: lazy(() => import('./views/DirectoryView.tsx').then((module) => ({ default: module.DirectoryView }))),
        },
      }
    : {}),
  ...(CAPABILITIES.plugins.runtime
    ? {
        plugins: {
          titleKey: 'integrations.views.plugins',
          icon: 'plugin',
          Panel: lazy(() => import('./views/PluginsView.tsx').then((module) => ({ default: module.PluginsView }))),
        },
      }
    : {}),
};
