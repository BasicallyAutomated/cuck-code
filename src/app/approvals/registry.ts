/**
 * The app's approval registry: the library's (APPROVAL_REGISTRY: preview kinds, button kinds, field widgets, risk
 * levels, statuses, presets) plus this app's own. Every approval card the app draws reads it — the chat's
 * `approval_request` parts (ApprovalRequestView) and the approvals center — so a kind registered here shows the same
 * way in both. A feature with a preview kind of its own adds it below; the steps and five examples:
 * docs/recipes/build-your-own-approval.md.
 *
 *  - `database_change`: a proposed row change to a linked database (src/api/contract/databases.ts), drawn with its
 *    exact statement and the row as a diff (./DatabaseChangePreview.tsx).
 *
 * Kept out of the entry: only the lazy chunks that draw a card import it.
 */
import {
  APPROVAL_REGISTRY,
  defineApprovalPreviewKind,
  extendApprovalRegistry,
  type ApprovalRegistry,
} from '@cuckcode/ui';
import { isDatabaseChangePreview } from './database-change-lines.ts';
import { DatabaseChangeApprovalPreview } from './DatabaseChangePreview.tsx';

export const APP_APPROVAL_REGISTRY: ApprovalRegistry = extendApprovalRegistry(APPROVAL_REGISTRY, {
  previews: {
    database_change: defineApprovalPreviewKind({
      component: DatabaseChangeApprovalPreview,
      accepts: isDatabaseChangePreview,
      icon: 'database',
    }),
  },
  actions: {},
  fields: {},
  risks: {},
  presets: {},
});
