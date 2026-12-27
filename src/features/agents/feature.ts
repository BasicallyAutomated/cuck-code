/**
 * The agents feature's manifest: its route (the page hosts the modules config/workbench.ts places on it, `?view=`),
 * its tab, its settings sections (custom instructions; what the AI remembers about you; importing conversations) and
 * its workbench modules (./modules.ts: runs, assistants, prompts, tools, connectors, spaces, knowledge, memory — each
 * shown where config/workbench.ts says, with its palette commands). Each piece follows its switch in
 * `CAPABILITIES.agents` (config/capabilities.ts). Enable, disable or reorder the tab in config/features.ts.
 */
import { CAPABILITIES } from '../../../config/capabilities.ts';
import { defineFeature, type FeatureSettingsSection } from '../../app/features/manifest.ts';
import { AGENT_MODULES } from './modules.ts';
import { AGENT_SEARCH } from './search.ts';

const settingsSections: readonly FeatureSettingsSection[] = [
  ...(CAPABILITIES.agents.personalization
    ? [
        {
          id: 'agents-personalization',
          titleKey: 'agents.personalization.title',
          group: 'ai',
          order: 40,
          keywords: ['settings.search.terms.personalization.aboutYou', 'settings.search.terms.personalization.respond'],
          load: () => import('./settings/PersonalizationSection.tsx'),
        } as const,
      ]
    : []),
  // Memory's switch and a count of its notes; the notes themselves are in the Memory module (wherever it lives).
  ...(CAPABILITIES.agents.memory
    ? [
        {
          id: 'agents-memory',
          titleKey: 'agents.views.memory',
          group: 'data',
          order: 10,
          keywords: [
            'settings.search.terms.memory.use',
            'settings.search.terms.memory.review',
            'settings.memory.manage',
          ],
          load: () => import('./settings/MemorySection.tsx'),
        } as const,
      ]
    : []),
  ...(CAPABILITIES.agents.import
    ? [
        {
          id: 'agents-import',
          titleKey: 'agents.import.title',
          group: 'data',
          order: 20,
          keywords: ['settings.search.terms.import'],
          load: () => import('./settings/ImportSection.tsx'),
        } as const,
      ]
    : []),
];

export const feature = defineFeature({
  id: 'agents',
  copy: () => import('../../copy/en/agents.ts'),
  routes: [{ id: 'agents', titleKey: 'shell.routes.agents', load: () => import('./route.tsx') }],
  nav: { icon: 'routeAgents', titleKey: 'shell.routes.agents', navPriority: 6 },
  settingsSections,
  // The palette finds memory notes and knowledge bases (./search.ts).
  search: AGENT_SEARCH,
  // No `prefetch`: the page opens on its first hosted module, whose own prefetch the app uses (src/app/workbench).
  workbench: AGENT_MODULES,
});
