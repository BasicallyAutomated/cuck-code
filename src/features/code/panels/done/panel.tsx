/** The Done tab in the Code tab's side bar (A2b.3, A2b.4): the definition of done and the verifier's verdicts. */
import { lazy } from 'react';
import type { CodePanel } from '../registry.ts';

export const panel: CodePanel = {
  id: 'done',
  slot: 'sidebar',
  order: 48,
  icon: 'verified',
  label: (t) => t('code.done.label'),
  available: ({ backend }) => backend.kind === 'server',
  Panel: lazy(async () => ({ default: (await import('./DoneView.tsx')).DoneView })),
};
