/**
 * The open request in the center: the approval card composed from its parts over useApproval (the "fully headless"
 * way, docs/recipes/build-your-own-approval.md), so the page's keys can drive it: A approves, R rejects, E opens the
 * edit form, C goes to the comment (the center always shows the comment box). A plan draws the PlanApprovalCard
 * (`chat.researchRuns`; off, the generic card).
 *
 * One tap (`approvals.oneTap` and the user's routing): a low-risk request approves in one tap; off, approving it asks
 * for a press-and-hold first. Medium and higher risk follow their preset (and high risk asks for a recent sign-in).
 */
import { useEffect, useRef, type RefObject } from 'react';
import { CAPABILITIES } from '../../../config/capabilities.ts';
import { isLowRisk, type ApprovalRequest } from '../../api/contract/index.ts';
import {
  ApprovalCard,
  PlanApprovalCard,
  useApproval,
  type ApprovalController,
  type ApprovalDecisionDraft,
  type ApprovalPreset,
} from '@cuckcode/ui';

/** What the page's keys do to the open request. */
export interface DetailCommands {
  readonly approve: () => void;
  readonly reject: () => void;
  readonly edit: () => void;
  readonly comment: () => void;
}

export interface ApprovalDetailProps {
  readonly request: ApprovalRequest;
  /** Absent: read-only (history). */
  readonly onDecision?: (draft: ApprovalDecisionDraft) => Promise<unknown>;
  readonly oneTap: boolean;
  readonly compact: boolean;
  readonly commandsRef: RefObject<DetailCommands | null>;
}

export function ApprovalDetail(props: ApprovalDetailProps) {
  const plan = props.request.preview.kind === 'plan' && CAPABILITIES.chat.researchRuns;
  return plan ? <PlanDetail {...props} /> : <ActionDetail {...props} />;
}

function PlanDetail({ request, onDecision, commandsRef }: ApprovalDetailProps) {
  useEffect(() => {
    commandsRef.current = null;
  }, [commandsRef]);
  return <PlanApprovalCard request={request} {...(onDecision === undefined ? {} : { onDecision })} />;
}

/** Focuses the first field (or the comment box) inside `root` once it is drawn. */
function focusInside(root: HTMLElement | null, selector: string): void {
  requestAnimationFrame(() => {
    const target = root?.querySelector<HTMLElement>(selector);
    target?.focus();
  });
}

function keyOf(approval: ApprovalController, effect: 'approve' | 'reject'): string | null {
  return approval.buttons.find((button) => button.action.effect === effect && button.scope === 'once')?.key ?? null;
}

function ActionDetail({ request, onDecision, oneTap, compact, commandsRef }: ApprovalDetailProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const overrides: Partial<ApprovalPreset> = {
    comment: 'always',
    ...(isLowRisk(request.risk) && !oneTap ? { confirm: 'hold' } : {}),
  };
  const approval = useApproval({ request, overrides, ...(onDecision === undefined ? {} : { onDecision }) });

  const latestRef = useRef(approval);
  useEffect(() => {
    latestRef.current = approval;
  });
  useEffect(() => {
    const choose = (effect: 'approve' | 'reject') => {
      const current = latestRef.current;
      const key = keyOf(current, effect);
      if (key !== null && current.interactive) current.choose(key);
    };
    commandsRef.current = {
      approve: () => {
        choose('approve');
      },
      reject: () => {
        choose('reject');
      },
      edit: () => {
        const current = latestRef.current;
        if (!current.interactive || current.request.fields === null) return;
        current.setEditing(true);
        focusInside(rootRef.current, '[data-part="fields"] input, [data-part="fields"] textarea');
      },
      comment: () => {
        focusInside(rootRef.current, '[data-part="comment"] textarea');
      },
    };
    return () => {
      commandsRef.current = null;
    };
  }, [commandsRef]);

  const steps = approval.preset.layout === 'steps' && approval.pending;
  const stepName = approval.steps[approval.step];
  const showPreview = !steps || stepName === 'review' || stepName === 'decide';
  const showForm = !steps || stepName !== 'review';

  return (
    <div ref={rootRef}>
      <ApprovalCard.Frame approval={approval} compact={compact}>
        <ApprovalCard.Header approval={approval} />
        {approval.preset.timer ? <ApprovalCard.Timer approval={approval} /> : null}
        {showPreview ? <ApprovalCard.Preview request={request} /> : null}
        {showForm ? <ApprovalCard.Fields approval={approval} /> : null}
        {showForm ? <ApprovalCard.Comment approval={approval} /> : null}
        <ApprovalCard.Actions approval={approval} />
        <ApprovalCard.Status request={request} />
        <ApprovalCard.Result request={request} />
      </ApprovalCard.Frame>
    </div>
  );
}
