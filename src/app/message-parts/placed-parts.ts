/**
 * The placed parts a chat on sessions draws itself, wherever it is shown (the one chat's surface, src/app/chat-surface;
 * the Chat tab's chats and the Code tab's projectless ones), in the reply's flow where they came (./ReplyFlow.tsx), by
 * ./PlacedPart.tsx:
 *  - `approval_request` (`approvals.inChat`): the approval card that decides in place (../approvals/
 *    ApprovalRequestView.tsx, the same card as everywhere else, following its record live);
 *  - `image_generation` (`media.imageGeneration`): the pictures it made, in the shared generation card
 *    (../images/GenerationCard.tsx: choose one, Upscale, Edit, Regenerate, Download), as the Images tab shows them.
 * The host's own placed kinds (the Chat tab's canvas documents and apps) are the host's to draw. Off: the part is
 * passed over.
 */
import { CAPABILITIES } from '../../../config/capabilities.ts';
import type { MessagePart } from '../../api/contract/index.ts';

/**
 * Whether the chat draws `part` here: true or false for the kinds this module owns (by their switches), null for any
 * other kind (the host decides).
 */
export function drawsSharedPart(part: MessagePart): boolean | null {
  switch (part.type) {
    case 'approval_request':
      return CAPABILITIES.approvals.inChat;
    case 'image_generation':
      return CAPABILITIES.media.imageGeneration;
    default:
      return null;
  }
}
