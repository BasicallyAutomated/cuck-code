/**
 * ActionApprovalCard — an action waiting for a person, then its outcome: the ApprovalCard parts in order (Header,
 * Timer, Preview, your `children`, Fields, Comment, Actions while pending; Status and Result once decided) over
 * useApproval. The preset (picked from the request unless given) sets how careful and how laid out it is.
 *
 * Announcements: once per request, politely, when it appears pending ("Mail agent asks for your approval: …") and
 * when its status changes after that ("…: Approved"), when the preset's `announce` is on.
 */
import { useEffect, useRef } from 'react';
import { t } from '../../adapters/strings.ts';
import type { ActionApprovalCardProps } from '../../types.ts';
import { useAnnounce } from '../../Announcer/useAnnounce.ts';
import { ApprovalCard } from '../ApprovalCard/parts.ts';
import { statusLabelFor, useApprovalRegistry } from '../registry.ts';
import { useApproval } from '../useApproval.ts';

/** Requests already announced as pending (module scope: a remounted card, a list re-render, do not repeat it). */
const announcedPending = new Set<string>();

export function ActionApprovalCard({
  request,
  preset,
  overrides,
  onDecision,
  onExpire,
  validate,
  compact = false,
  children,
  now,
}: ActionApprovalCardProps) {
  const registry = useApprovalRegistry();
  const announce = useAnnounce();
  const approval = useApproval({
    request,
    ...(preset === undefined ? {} : { preset }),
    ...(overrides === undefined ? {} : { overrides }),
    ...(onDecision === undefined ? {} : { onDecision }),
    ...(onExpire === undefined ? {} : { onExpire }),
    ...(validate === undefined ? {} : { validate }),
    ...(now === undefined ? {} : { now }),
  });
  const shouldAnnounce = approval.preset.announce;
  const lastStatus = useRef(request.status);

  useEffect(() => {
    if (!shouldAnnounce) return;
    if (request.status === 'pending' && !announcedPending.has(request.id)) {
      announcedPending.add(request.id);
      announce(t('ui.approval.announce.pending', { requester: request.requester.name, title: request.title }));
    } else if (request.status !== lastStatus.current) {
      announce(
        t('ui.approval.announce.decided', {
          title: request.title,
          status: statusLabelFor(registry, request.status).label(),
        }),
      );
    }
    lastStatus.current = request.status;
  }, [announce, registry, request.id, request.requester.name, request.status, request.title, shouldAnnounce]);

  const steps = approval.preset.layout === 'steps' && approval.pending;
  const stepName = approval.steps[approval.step];
  const showPreview = !steps || stepName === 'review' || stepName === 'decide';
  const showForm = !steps || stepName !== 'review';

  return (
    <ApprovalCard.Frame approval={approval} compact={compact}>
      <ApprovalCard.Header approval={approval} />
      {approval.preset.timer ? <ApprovalCard.Timer approval={approval} /> : null}
      {showPreview ? <ApprovalCard.Preview request={request} /> : null}
      {children}
      {showForm ? <ApprovalCard.Fields approval={approval} /> : null}
      {showForm ? <ApprovalCard.Comment approval={approval} /> : null}
      <ApprovalCard.Actions approval={approval} />
      <ApprovalCard.Status request={request} />
      <ApprovalCard.Result request={request} />
    </ApprovalCard.Frame>
  );
}
