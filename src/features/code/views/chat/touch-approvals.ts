/**
 * What waits for the person, on a phone (2026-12-11):
 * a proposed edit or a permission request still waiting is the phone's large card for one thumb (the chat kit's
 * PhoneApprovalCard: See the change, Accept, Reject; Allow once, Allow for this session, Deny; every button a touch
 * target tall), in any chat on the compact layout. Once decided, and on a wider layout, it is the desk's own card.
 * Only the phone's old timeline drew these (A2.38); the one chat's transcript draws them everywhere now.
 */
import { createElement } from 'react';
import { useShellLayout } from '../../../../app/shell/shell-context.ts';
import { PhoneApprovalCard } from '@cuckcode/chat-ui';
import { AGENT_PART_RENDERERS, type FileEditCardProps, type PermissionPromptProps } from '@cuckcode/ui';

const useCompact = (): boolean => useShellLayout().layout === 'compact';

function FileEdit(props: FileEditCardProps) {
  const compact = useCompact();
  const { part, onAction, busy, onOpenDiff } = props;
  if (!compact || part.status !== 'pending' || onAction === undefined)
    return createElement(AGENT_PART_RENDERERS.file_edit, props);
  return createElement(PhoneApprovalCard, {
    part,
    onAction,
    ...(busy === undefined ? {} : { busy }),
    ...(onOpenDiff === undefined
      ? {}
      : {
          onViewDiff: () => {
            onOpenDiff();
          },
        }),
  });
}

function Permission(props: PermissionPromptProps) {
  const compact = useCompact();
  const { part, onAction, busy } = props;
  if (!compact || part.status !== 'pending' || onAction === undefined)
    return createElement(AGENT_PART_RENDERERS.permission_request, props);
  return createElement(PhoneApprovalCard, { part, onAction, ...(busy === undefined ? {} : { busy }) });
}

export const TOUCH_APPROVAL_RENDERERS = { file_edit: FileEdit, permission_request: Permission } as const;
