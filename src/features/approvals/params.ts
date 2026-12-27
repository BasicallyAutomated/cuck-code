/**
 * The approvals center's URL, dependency-free (the manifest's deep link and notification kind build paths with it, and
 * the manifest is part of the entry chunk): `/approvals` lists what is waiting, `/approvals/<id>` opens one request
 * beside the list (alone on a phone), `?view=history` shows the decided ones.
 */
import { paths } from '../../app/route-paths.ts';

export const APPROVAL_PARAM = 'approvalId';
export const VIEW_PARAM = 'view';
export type CenterView = 'pending' | 'history';

const query = (view: CenterView): string => (view === 'history' ? `?${VIEW_PARAM}=history` : '');

/** The center, waiting requests (or the history). */
export const approvalsPath = (view: CenterView = 'pending'): string => `${paths.route('approvals')}${query(view)}`;

/** One request, open in the center (a notification, a deep link, the chat's link). */
export const approvalPath = (approvalId: string, view: CenterView = 'pending'): string =>
  `${paths.item('approvals', approvalId)}${query(view)}`;
