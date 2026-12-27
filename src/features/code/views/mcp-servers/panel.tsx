import { lazy } from 'react';
import type { CodePanel } from '../../panels/registry.ts';

/**
 * The MCP tab in the Code tab's side bar (A5.3): the registry's servers this project can turn on, why one cannot be
 * used, and what the project's own .mcp.json suggests (never connected by itself). Server-hosted projects only: an MCP
 * server runs in the project's sandbox. Lazy chunk.
 */
export const panel: CodePanel = {
  id: 'mcp-servers',
  slot: 'sidebar',
  order: 47,
  icon: 'connector',
  label: (t) => t('mcpServers.label'),
  available: ({ backend }) => backend.kind === 'server',
  Panel: lazy(() => import('./ProjectPanel.tsx').then((module) => ({ default: module.ProjectPanel }))),
};
