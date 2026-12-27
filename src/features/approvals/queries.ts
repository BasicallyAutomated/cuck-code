/**
 * The center's own list request: waiting or history, everyone's or the user's. The keys, the other requests and the
 * cache updates are shared with the chat's cards, the inbox button and the mail gate (src/app/approvals/queries.ts),
 * so a decision anywhere updates the center.
 */
import type { ApiClient } from '../../api/index.ts';
import { approvalsQuery } from '../../app/approvals/queries.ts';
import type { CenterView } from './params.ts';

export type AssigneeFilter = 'me' | 'anyone';

/** The center's list (the manifest's prefetch warms the default: waiting, anyone's). */
export const centerQuery = (api: ApiClient, view: CenterView = 'pending', assignee: AssigneeFilter = 'anyone') =>
  approvalsQuery(api, {
    state: view === 'history' ? 'decided' : 'pending',
    ...(assignee === 'me' ? { assignee } : {}),
  });
