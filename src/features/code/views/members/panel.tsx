/**
 * The Members tab in the Code tab's side bar (A1.3): who the project is shared with. Every project, a personal one too,
 * in local mode as on a server (2026-12-04, accounts phase 3c: an app has people now), so it is always offered;
 * on a phone, an opener on the More view (`phonePanel`).
 */
import { lazy } from 'react';
import type { CodePanel } from '../../panels/registry.ts';
import { MEMBERS_ICON } from './icon.ts';
import { PhoneMembers } from './PhoneMembers.tsx';

export const panel: CodePanel = {
  id: 'members',
  slot: 'sidebar',
  order: 47,
  icon: MEMBERS_ICON,
  label: (t) => t('projectMembers.label'),
  Panel: lazy(() => import('./MembersView.tsx').then((module) => ({ default: module.MembersView }))),
};

/** On a phone (no side bar there): an opener on the More view that opens the panel as a sheet. */
export const phonePanel: CodePanel = {
  id: 'members-phone',
  slot: 'agent',
  order: 93,
  icon: MEMBERS_ICON,
  label: (t) => t('projectMembers.label'),
  Panel: PhoneMembers,
};
