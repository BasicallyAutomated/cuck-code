import { lazy } from 'react';
import type { CodePanel } from '../../panels/registry.ts';

/**
 * The Room tab in the Code tab's side bar (A2.41): the project's coordination room and its organisation's, where
 * people and agent sessions post, claim and hand over. Server-hosted projects only (the rooms live on the server).
 * Lazy chunk.
 */
export const panel: CodePanel = {
  id: 'room',
  slot: 'sidebar',
  order: 47,
  icon: 'message',
  label: (t) => t('room.label'),
  available: ({ backend }) => backend.kind === 'server',
  Panel: lazy(() => import('./RoomView.tsx').then((module) => ({ default: module.RoomView }))),
};
