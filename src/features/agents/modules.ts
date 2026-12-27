/**
 * The agents feature's workbench modules (src/app/workbench) — THE list of its AI-management surfaces: runs,
 * assistants, prompts, tools, connectors, spaces, knowledge and memory. Where each shows (the Lab, the Agents page,
 * its own tab, Settings, the admin console, or nowhere) is config/workbench.ts, not this file. Each entry reads its
 * capability switch and its placement, so a switched-off module leaves no route, tab, command, request or chunk.
 * Each panel is its own lazy chunk and owns its fetching (its StateView) and overlays (`params`).
 *
 * Light on purpose (no React, no copy): the manifest is part of the entry chunk.
 */
import { CAPABILITIES } from '../../../config/capabilities.ts';
import { WORKBENCH } from '../../../config/workbench.ts';
import type { WorkbenchModule } from '../../app/workbench/module.ts';
import { AGENTS_DETAIL_PARAMS, AGENTS_NEW_PARAM } from './params.ts';
import { prefetchView } from './prefetch.ts';

export const AGENT_MODULES: readonly WorkbenchModule[] = [
  ...(CAPABILITIES.agents.runs && WORKBENCH.runs !== 'off'
    ? [
        {
          id: 'runs',
          titleKey: 'agents.views.runs',
          descriptionKey: 'agents.viewDescriptions.runs',
          icon: 'run',
          group: 'orchestrate',
          load: () => import('./views/RunsView.tsx').then((module) => ({ Panel: module.RunsView })),
          params: [AGENTS_DETAIL_PARAMS.run, AGENTS_NEW_PARAM],
          prefetch: (context) => prefetchView(context, 'runs'),
          commands: [
            {
              id: 'agents.newRun',
              titleKey: 'agents.commands.newRun',
              icon: 'run',
              keywordsKey: 'agents.commands.newRunKeywords',
              params: { [AGENTS_NEW_PARAM]: '' },
            },
          ],
        } as const satisfies WorkbenchModule,
      ]
    : []),
  ...(CAPABILITIES.agents.assistants && WORKBENCH.assistants !== 'off'
    ? [
        {
          id: 'assistants',
          titleKey: 'agents.views.assistants',
          descriptionKey: 'agents.viewDescriptions.assistants',
          icon: 'assistant',
          group: 'build',
          load: () => import('./views/AssistantsView.tsx').then((module) => ({ Panel: module.AssistantsView })),
          params: [AGENTS_NEW_PARAM],
          prefetch: (context) => prefetchView(context, 'assistants'),
        } as const satisfies WorkbenchModule,
      ]
    : []),
  ...(CAPABILITIES.agents.prompts && WORKBENCH.prompts !== 'off'
    ? [
        {
          id: 'prompts',
          titleKey: 'agents.views.prompts',
          descriptionKey: 'agents.viewDescriptions.prompts',
          icon: 'prompt',
          group: 'build',
          load: () => import('./views/PromptsView.tsx').then((module) => ({ Panel: module.PromptsView })),
          params: [AGENTS_NEW_PARAM],
          prefetch: (context) => prefetchView(context, 'prompts'),
        } as const satisfies WorkbenchModule,
      ]
    : []),
  ...(CAPABILITIES.agents.tools && WORKBENCH.tools !== 'off'
    ? [
        {
          id: 'tools',
          titleKey: 'agents.views.tools',
          descriptionKey: 'agents.viewDescriptions.tools',
          icon: 'tool',
          group: 'build',
          load: () => import('./views/ToolsView.tsx').then((module) => ({ Panel: module.ToolsView })),
          prefetch: (context) => prefetchView(context, 'tools'),
        } as const satisfies WorkbenchModule,
      ]
    : []),
  ...(CAPABILITIES.agents.connectors && WORKBENCH.connectors !== 'off'
    ? [
        {
          id: 'connectors',
          titleKey: 'agents.views.connectors',
          descriptionKey: 'agents.viewDescriptions.connectors',
          icon: 'connector',
          group: 'build',
          load: () => import('./views/ConnectorsView.tsx').then((module) => ({ Panel: module.ConnectorsView })),
          params: [AGENTS_DETAIL_PARAMS.connector, AGENTS_NEW_PARAM],
          prefetch: (context) => prefetchView(context, 'connectors'),
          commands: [
            {
              id: 'agents.addConnector',
              titleKey: 'agents.commands.addConnector',
              icon: 'connector',
              keywordsKey: 'agents.commands.addConnectorKeywords',
              params: { [AGENTS_NEW_PARAM]: '' },
            },
          ],
        } as const satisfies WorkbenchModule,
      ]
    : []),
  ...(CAPABILITIES.agents.spaces && WORKBENCH.spaces !== 'off'
    ? [
        {
          id: 'spaces',
          titleKey: 'agents.views.spaces',
          descriptionKey: 'agents.viewDescriptions.spaces',
          icon: 'space',
          group: 'knowledge',
          load: () => import('./views/SpacesView.tsx').then((module) => ({ Panel: module.SpacesView })),
          params: [AGENTS_DETAIL_PARAMS.space, AGENTS_NEW_PARAM],
          prefetch: (context) => prefetchView(context, 'spaces'),
        } as const satisfies WorkbenchModule,
      ]
    : []),
  ...(CAPABILITIES.agents.knowledge && WORKBENCH.knowledge !== 'off'
    ? [
        {
          id: 'knowledge',
          titleKey: 'agents.views.knowledge',
          descriptionKey: 'agents.viewDescriptions.knowledge',
          icon: 'knowledge',
          group: 'knowledge',
          load: () => import('./views/KnowledgeView.tsx').then((module) => ({ Panel: module.KnowledgeView })),
          params: [AGENTS_DETAIL_PARAMS.knowledge, AGENTS_NEW_PARAM],
          prefetch: (context) => prefetchView(context, 'knowledge'),
        } as const satisfies WorkbenchModule,
      ]
    : []),
  ...(CAPABILITIES.agents.memory && WORKBENCH.memory !== 'off'
    ? [
        {
          id: 'memory',
          titleKey: 'agents.views.memory',
          descriptionKey: 'agents.viewDescriptions.memory',
          icon: 'memory',
          group: 'knowledge',
          load: () => import('./views/MemoryView.tsx').then((module) => ({ Panel: module.MemoryView })),
          prefetch: (context) => prefetchView(context, 'memory'),
          commands: [{ id: 'agents.memory', titleKey: 'agents.commands.memory', icon: 'memory' }],
        } as const satisfies WorkbenchModule,
      ]
    : []),
];
