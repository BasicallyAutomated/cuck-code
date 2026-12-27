import { lazy } from 'react';
import type { CodePanel } from '../../panels/registry.ts';

/** The Knowledge tab in the side bar: `/init`'s documents and the project's memories. */
export const panel: CodePanel = {
  id: 'knowledge',
  slot: 'sidebar',
  order: 50,
  icon: 'document',
  label: (t) => t('code.knowledge.title'),
  Panel: lazy(() => import('./KnowledgePanel.tsx').then((module) => ({ default: module.KnowledgePanel }))),
};
