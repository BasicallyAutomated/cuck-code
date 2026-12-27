/**
 * The Previews panel's place in the Code tab: a bottom-panel tab, on the server's sandbox only (the panel registry).
 * Inside AutoHUB too (hub API 2.10): the plugin serves a preview on the hub's origin through its preview door
 * (./preview-url.ts), so the Preview tab, its element picking and Open work there as they do on the app's own page.
 */
import { lazy } from 'react';
import type { CodePanel } from '../../panels/registry.ts';
import { PhonePreviews } from './PhonePreviews.tsx';

export const panel: CodePanel = {
  id: 'previews',
  slot: 'bottom',
  order: 50,
  icon: 'play',
  label: (t) => t('code.previews.label'),
  // Previews run in the server's sandboxes: a local folder (local mode, the desktop's own) has none.
  available: (workspace) => workspace.backend.kind === 'server',
  // Its own chunk, loaded when the tab is first opened (out of the Code tab's load).
  Panel: lazy(() => import('./PreviewsPanel.tsx').then((module) => ({ default: module.PreviewsPanel }))),
};

/** On a phone (no bottom panel there): a section above the agent's transcript that opens the panel as a sheet. */
export const phonePanel: CodePanel = {
  id: 'previews-phone',
  slot: 'agent',
  order: 90,
  icon: 'play',
  label: (t) => t('code.previews.label'),
  available: (workspace) => workspace.backend.kind === 'server',
  Panel: PhonePreviews,
};
