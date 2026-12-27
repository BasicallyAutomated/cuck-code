/** The attention page's URL, dependency-free (the manifest is part of the entry chunk): `/attention` is the inbox, `?view=brief` the morning brief. */
import { FEATURES } from '../../../config/features.ts';
import { paths, type PageRouteId } from '../../app/route-paths.ts';

/** The Code tab's id, checked against FEATURES (as the fleet board's links do): without the tab, a session item has no link. */
const CODE_TAB = 'code';
/** The approvals center's id, checked the same way: without it, an approval item has no link. */
const APPROVALS_TAB = 'approvals';
const isTab = (id: string): id is PageRouteId => (FEATURES as readonly string[]).includes(id);

export const VIEW_PARAM = 'view';
export type AttentionView = 'inbox' | 'brief';

export const attentionPath = (view: AttentionView = 'inbox'): string =>
  `${paths.route('attention')}${view === 'brief' ? `?${VIEW_PARAM}=brief` : ''}`;

/** Where an item opens: an approval in the approvals center, a session's project in the Code tab. */
export function itemTarget(item: {
  readonly kind: string;
  readonly projectId: string;
  readonly partId: string | null;
  readonly source: { readonly kind: string; readonly runId?: string };
}): string | null {
  // An approval opens in the approvals center (`/approvals/<id>`).
  if (item.kind === 'permission' && item.source.kind === 'run' && item.partId !== null) {
    return isTab(APPROVALS_TAB) ? paths.item(APPROVALS_TAB, item.partId) : null;
  }
  // A session opens in its project in the Code tab (the tab's `?project=` param).
  if (item.source.kind === 'session')
    return isTab(CODE_TAB) ? `${paths.route(CODE_TAB)}?project=${item.projectId}` : null;
  return null;
}
