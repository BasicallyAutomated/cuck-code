/** The Claude Code tab in the Code tab's side bar: the project's transfer from Claude Code and its takeover. */
import { lazy } from 'react';
import type { CodePanel } from '../../panels/registry.ts';

export const panel: CodePanel = {
  id: 'claude-transfer',
  slot: 'sidebar',
  order: 48,
  icon: 'transfer',
  label: (t) => t('code.claudeTransfer.panel.label'),
  available: ({ backend }) => backend.kind === 'server',
  Panel: lazy(async () => ({ default: (await import('./TransferPanel.tsx')).TransferPanel })),
};
