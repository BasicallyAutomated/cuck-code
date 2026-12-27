/**
 * Pin or unpin a session (2026-11-25; CodeSession.pinnedAt): a toggle in the session's header (the agent pane,
 * a chat's header, the phone's header) and on the Chats rows. Pressed while pinned; its name says what a press does.
 */
import { IconButton } from '@cuckcode/ui';
import { useCopy } from '../../../../copy/index.ts';

export function PinSessionAction({
  pinned,
  onToggle,
  disabled = false,
  title,
}: {
  readonly pinned: boolean;
  readonly onToggle: (next: boolean) => void;
  readonly disabled?: boolean;
  /** The session's title, for a row's toggle ("Pin Trip ideas"); absent: the open session's header. */
  readonly title?: string;
}) {
  const t = useCopy();
  const label =
    title === undefined
      ? t(pinned ? 'code.agent.sessions.unpin' : 'code.agent.sessions.pin')
      : t(pinned ? 'code.pinned.unpinNamed' : 'code.pinned.pinNamed', { title });
  return (
    <IconButton
      icon="pin"
      variant="ghost"
      size="sm"
      label={label}
      pressed={pinned}
      disabled={disabled}
      onClick={() => {
        onToggle(!pinned);
      }}
    />
  );
}
