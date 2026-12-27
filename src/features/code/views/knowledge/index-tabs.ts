/**
 * Which project-index tabs the Knowledge panel shows (./KnowledgePanel.tsx), from the `knowledge` switches: Index
 * needs `codeIndex`; Systems needs `codeIndex` and `systems`. Off means no tab and no request.
 */
import { CAPABILITIES } from '../../../../../config/capabilities.ts';

export type KnowledgeIndexTab = 'index' | 'systems';

export function knowledgeIndexTabs(): readonly KnowledgeIndexTab[] {
  if (!CAPABILITIES.knowledge.codeIndex) return [];
  return CAPABILITIES.knowledge.systems ? ['index', 'systems'] : ['index'];
}
